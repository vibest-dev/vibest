import { shellQuote } from "@vibest/schema/layout"
import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"

import { BASELINE_ENVIRONMENT_SCHEMA } from "./migration/baseline.ts"

export const ENVIRONMENT_MIGRATION_ID = "20261213000000_environment"

export const APPLICATION_ID = 0x76696265

export const MIGRATION_TABLE = "migration"

export const BASELINE_MIGRATIONS = [
  "20261125000000_automation",
  "20261129000000_opencode_ids",
  "20261129000001_task_attention",
  "20261130000000_project_id",
  "20261130000001_project_archive",
  "20261203000000_issue",
  "20261204000000_inbox_steer",
  "20261204000000_session_choice",
  "20261208000000_event_log",
  "20261209000000_automation_folder",
  "20261209000001_one_machine",
  "20261209000002_vocabulary",
  "20261209000003_actor",
  "20261210000000_actor_names",
  "20261210000001_stored_names",
  "20261210000002_automation_target",
  "20261210000003_event_no_delete",
  "20261210000004_attention_ui",
] as const

export const APPEND_ONLY_TRIGGER = `CREATE TRIGGER event_no_update BEFORE UPDATE ON event
    BEGIN SELECT RAISE(ABORT, 'event is append-only'); END`

export const LOG_SCHEMA = [
  `PRAGMA application_id = ${APPLICATION_ID}`,
  `CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT`,
  `CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL) STRICT`,
  `CREATE TABLE event_sequence (aggregate_id TEXT PRIMARY KEY, seq INTEGER NOT NULL) STRICT`,
  `CREATE TABLE event (
    position     INTEGER PRIMARY KEY AUTOINCREMENT,
    id           TEXT    NOT NULL UNIQUE,
    aggregate_id TEXT    NOT NULL REFERENCES event_sequence(aggregate_id) ON DELETE CASCADE,
    seq          INTEGER NOT NULL,
    created      INTEGER NOT NULL,
    type         TEXT    NOT NULL,
    data         TEXT    NOT NULL,
    UNIQUE (aggregate_id, seq)
  ) STRICT`,
  `CREATE INDEX event_aggregate_type_seq ON event (aggregate_id, type, seq)`,
  APPEND_ONLY_TRIGGER,
  `CREATE TRIGGER event_no_delete BEFORE DELETE ON event
    BEGIN SELECT RAISE(ABORT, 'event is append-only'); END`,
]

const objectsOf = (schema: ReadonlyArray<string>) =>
  schema.flatMap((statement) => {
    const found = /^CREATE (?:UNIQUE )?(TABLE|INDEX|TRIGGER) (\w+)/.exec(statement)

    return found ? [{ type: found[1]!.toLowerCase(), name: found[2]!, statement }] : []
  })

export class DatabaseOpenFailed extends Schema.TaggedError<DatabaseOpenFailed>()("DatabaseOpenFailed", {
  file: Schema.String,
  message: Schema.String,
}) {}

export class SchemaMismatch extends Schema.TaggedError<SchemaMismatch>()("SchemaMismatch", {
  version: Schema.Number,
  applicationId: Schema.Number,
  detail: Schema.optional(Schema.String),
  older: Schema.optional(Schema.Boolean),
  unknownMigration: Schema.optional(Schema.String),
  missingMigration: Schema.optional(Schema.String),
  file: Schema.optional(Schema.String),
}) {
  override get message() {
    const file = this.file ?? "vibest.db"

    if (this.unknownMigration !== undefined)
      return `${file} was migrated by a newer vibest (migration ${this.unknownMigration}): run vibest upgrade`

    if (this.missingMigration !== undefined)
      return `${file} was last opened by a vibest older than 0.0.2-beta.17 (migration ${this.missingMigration} is not applied), which this vibest cannot upgrade. Nothing in it was changed. Install vibest 0.0.2-beta.17, start it once (vibest server start), then run vibest upgrade`
    const aside = `To start empty, with vibestd stopped, move it aside with its -wal and -shm files: for f in ${["", "-wal", "-shm"].map((suffix) => shellQuote(file + suffix)).join(" ")}; do [ -e "$f" ] && mv "$f" "$f.old"; done (the sessions, results and queued messages it holds are lost; agents still running keep running, but vibest no longer knows them)`

    if (this.older)
      return `${file} is from an older vibest (its tables are the shape from before this release). ${aside}`
    const id = `0x${(this.applicationId >>> 0).toString(16)}`
    const extra = this.detail === undefined ? "" : `, ${this.detail}`

    return `${file} is not this vibest's schema (application_id ${id}, v${this.version}${extra}). ${aside}`
  }
}

export const mismatch = (version: number, applicationId: number, detail?: string) =>
  new SchemaMismatch({ version, applicationId, ...(detail !== undefined && { detail }) })

const canonical = (statement: string) =>
  statement.replace(/'[^']*'|[\s"]/gu, (part) => (part.startsWith("'") ? part : ""))

export const inspectSchema = (
  knownMigrations: ReadonlySet<string> = new Set([
    ...BASELINE_MIGRATIONS,
    ENVIRONMENT_MIGRATION_ID,
    EXECUTION_COMPLETED_MIGRATION_ID,
    GUEST_MIGRATION_ID,
  ]),
  schema?: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const rows = yield* sql<{
      type: string | null
      name: string | null
      sql: string | null
      applicationId: number
      userVersion: number
    }>`SELECT type, name, sql, application_id, user_version FROM pragma_application_id
      CROSS JOIN pragma_user_version LEFT JOIN sqlite_master ON sql IS NOT NULL`

    const { applicationId, userVersion } = rows[0]!
    const has = (type: string, name: string) => rows.some((row) => row.type === type && row.name === name)

    if (rows[0]!.name === null && applicationId === 0 && userVersion === 0) return "empty" as const

    if (applicationId !== APPLICATION_ID) return yield* mismatch(userVersion, applicationId)

    if (!has("table", MIGRATION_TABLE))
      return yield* new SchemaMismatch({ version: userVersion, applicationId, older: true })

    if (has("table", "meta") || !has("table", "event_sequence") || !has("table", "kv"))
      return yield* new SchemaMismatch({ version: userVersion, applicationId, older: true })

    const applied = new Set((yield* sql<{ id: string }>`SELECT id FROM migration`).map((row) => row.id))
    const unknown = [...applied].find((id) => !knownMigrations.has(id))

    if (unknown !== undefined)
      return yield* new SchemaMismatch({ version: userVersion, applicationId, unknownMigration: unknown })

    const missing = BASELINE_MIGRATIONS.find((id) => !applied.has(id))

    if (missing !== undefined)
      return yield* new SchemaMismatch({ version: userVersion, applicationId, missingMigration: missing })

    if (userVersion !== 0) return yield* mismatch(userVersion, applicationId)

    const baseline = !applied.has(ENVIRONMENT_MIGRATION_ID)
    const pending = [...knownMigrations].some((id) => !applied.has(id))

    const projections = baseline
      ? BASELINE_PROJECTION_SCHEMA
      : applied.has(GUEST_MIGRATION_ID)
        ? PROJECTION_SCHEMA
        : applied.has(EXECUTION_COMPLETED_MIGRATION_ID)
          ? BEFORE_GUEST_SCHEMA
          : BEFORE_GUEST_SCHEMA.map((statement) =>
              statement === EXECUTION_TABLE ? SUCCEEDED_EXECUTION_TABLE : statement,
            )

    const expected = objectsOf(schema && !pending ? schema : [...LOG_SCHEMA, ...projections, ...AUTOMATION_SCHEMA])

    for (const { type, name, statement } of expected) {
      const found = rows.find((row) => row.type === type && row.name === name)

      if (!found?.sql) return yield* mismatch(userVersion, applicationId, `missing ${name}`)

      const stored =
        baseline && name === "session"
          ? found.sql.replace(/(harness|runtime)\s+TEXT NOT NULL DEFAULT ''/gu, "$1 TEXT NOT NULL")
          : found.sql

      if (canonical(stored) !== canonical(statement))
        return yield* mismatch(userVersion, applicationId, `unexpected definition of ${name}`)
    }

    if (baseline) {
      const extra = rows.find(
        (row) => !row.name?.startsWith("sqlite_") && !expected.some((object) => object.name === row.name),
      )

      if (extra) return yield* mismatch(userVersion, applicationId, `unexpected ${extra.name}`)
    }

    if (!(yield* sql`SELECT 1 FROM kv WHERE key = 'event_log' AND value <> ''`).length)
      return yield* mismatch(userVersion, applicationId, "missing event_log")

    return "ready" as const
  })

const hex = (length: number) => "[0-9a-f]".repeat(length)

const uuid = (column: string) =>
  `instr(${column}, char(0)) = 0 AND ${column} GLOB '${hex(8)}-${hex(4)}-4${hex(3)}-[89ab]${hex(3)}-${hex(12)}'`

export const EXECUTION_COMPLETED_MIGRATION_ID = "20261214000000_execution_completed"

const executionTable = (outcomes: string) => `CREATE TABLE execution (
    session_id   TEXT NOT NULL,
    id           INTEGER NOT NULL,
    process_id   INTEGER,
    typed        TEXT,
    allocated_at INTEGER NOT NULL,
    started_at   INTEGER,
    outcome      TEXT CHECK (outcome IN (${outcomes})),
    failure      TEXT,
    failure_kind TEXT CHECK (failure_kind IN ('limit')),
    reply        TEXT,
    ended_at     INTEGER,
    owner        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, id)
  ) STRICT`

export const EXECUTION_TABLE = executionTable("'completed', 'failed', 'interrupted', 'lost', 'not_started'")

export const SUCCEEDED_EXECUTION_TABLE = executionTable("'succeeded', 'failed', 'interrupted', 'lost', 'not_started'")

export const GUEST_MIGRATION_ID = "20261222000000_guest"

const SSH_ENVIRONMENT_TABLE = `CREATE TABLE environment (
    environment_id TEXT PRIMARY KEY CHECK (${uuid("environment_id")}),
    name         TEXT NOT NULL,
    target       TEXT NOT NULL,
    connected_at INTEGER NOT NULL,
    created_at   INTEGER NOT NULL
  ) STRICT`

const ENVIRONMENT_TABLE = SSH_ENVIRONMENT_TABLE.replace(/\) STRICT$/, ", public_key TEXT) STRICT")

export const GUEST_TABLE = `CREATE TABLE guest (
    environment_id TEXT PRIMARY KEY,
    public_key     TEXT NOT NULL UNIQUE,
    name           TEXT NOT NULL,
    created_at     INTEGER NOT NULL
  ) STRICT`

export const ENVIRONMENT_SCHEMA = [
  `CREATE TABLE session (
    id                    TEXT PRIMARY KEY,
    project_id            TEXT NOT NULL,
    parent_session_id     TEXT,
    agent                 TEXT NOT NULL,
    title                 TEXT NOT NULL,
    directory             TEXT NOT NULL,
    origin_environment_id TEXT CHECK (${uuid("origin_environment_id")}),
    origin_project_id     TEXT,
    origin_session_id     TEXT,
    created_at            INTEGER NOT NULL,
    ended_at              INTEGER,
    process_id            INTEGER,
    active_at             INTEGER,
    message_id            INTEGER,
    harness               TEXT NOT NULL,
    provider              TEXT,
    model                 TEXT,
    runtime               TEXT NOT NULL
  ) STRICT`,
  `CREATE INDEX session_project ON session (project_id)`,
  `CREATE INDEX session_parent ON session (parent_session_id)`,
  `CREATE INDEX session_live ON session (directory) WHERE ended_at IS NULL`,
  `CREATE INDEX session_origin ON session (origin_environment_id, origin_project_id) WHERE origin_environment_id IS NOT NULL`,
  `CREATE INDEX session_waiting ON session (created_at) WHERE ended_at IS NULL`,
  `CREATE TABLE session_edge (
    from_environment_id TEXT NOT NULL CHECK (${uuid("from_environment_id")}),
    from_session_id     TEXT NOT NULL,
    to_environment_id   TEXT NOT NULL CHECK (${uuid("to_environment_id")}),
    to_session_id       TEXT NOT NULL,
    PRIMARY KEY (from_environment_id, from_session_id, to_environment_id, to_session_id)
  ) STRICT`,
  `CREATE INDEX session_edge_to ON session_edge (to_environment_id, to_session_id)`,
  `CREATE TABLE unresolved_edge (
    from_session_id TEXT NOT NULL,
    to_machine_id   TEXT NOT NULL DEFAULT '',
    to_session_id   TEXT NOT NULL,
    PRIMARY KEY (from_session_id, to_machine_id, to_session_id)
  ) STRICT`,
  `CREATE TABLE inbox (
    recipient_session_id   TEXT    NOT NULL,
    id                     INTEGER NOT NULL,
    sender_type            TEXT    NOT NULL CHECK (sender_type IN ('session', 'plugin', 'vibest', 'user')),
    sender_session_id      TEXT,
    sender_agent           TEXT,
    sender_title           TEXT,
    sender_environment_name TEXT,
    sender_plugin          TEXT,
    source_environment_id  TEXT CHECK (${uuid("source_environment_id")}),
    run_project_id         TEXT,
    about_session_id       TEXT,
    text                   TEXT    NOT NULL,
    request_id             TEXT,
    transfer_id            TEXT,
    status                 TEXT    NOT NULL CHECK (status IN ('pending', 'delivering', 'delivered', 'failed', 'dropped')),
    sender_execution_id    INTEGER,
    recipient_execution_id INTEGER,
    enqueued_at            INTEGER NOT NULL DEFAULT 0,
    delivery               TEXT    NOT NULL DEFAULT 'queue' CHECK (delivery IN ('steer', 'queue')),
    PRIMARY KEY (recipient_session_id, id)
  ) STRICT`,
  `CREATE INDEX inbox_status ON inbox (status, recipient_session_id)`,
  `CREATE INDEX inbox_sender ON inbox (sender_session_id) WHERE sender_session_id IS NOT NULL`,
  `CREATE INDEX inbox_about ON inbox (about_session_id) WHERE about_session_id IS NOT NULL`,
  `CREATE INDEX inbox_recipient_execution ON inbox (recipient_session_id, recipient_execution_id) WHERE recipient_execution_id IS NOT NULL`,
  `CREATE UNIQUE INDEX inbox_session_request ON inbox (source_environment_id, sender_session_id, request_id)
    WHERE sender_type = 'session' AND request_id IS NOT NULL AND run_project_id IS NULL`,
  `CREATE UNIQUE INDEX inbox_plugin_request ON inbox (sender_plugin, request_id)
    WHERE sender_type = 'plugin' AND request_id IS NOT NULL AND run_project_id IS NULL`,
  `CREATE UNIQUE INDEX inbox_actor_request ON inbox (sender_type, request_id)
    WHERE sender_type IN ('user', 'vibest') AND request_id IS NOT NULL AND run_project_id IS NULL`,
  `CREATE UNIQUE INDEX inbox_run_request ON inbox (run_project_id, source_environment_id, request_id)
    WHERE run_project_id IS NOT NULL AND request_id IS NOT NULL`,
  `CREATE UNIQUE INDEX inbox_transfer ON inbox (source_environment_id, transfer_id) WHERE transfer_id IS NOT NULL`,
  SSH_ENVIRONMENT_TABLE,
  `CREATE TABLE remote (
    id           TEXT PRIMARY KEY CHECK (${uuid("id")}),
    name         TEXT NOT NULL,
    connected_at INTEGER NOT NULL,
    calls_me     TEXT NOT NULL DEFAULT ''
  ) STRICT`,
  `CREATE TABLE outbox (
    id           TEXT PRIMARY KEY CHECK (length(id) = 36),
    seq          INTEGER NOT NULL,
    environment_id TEXT NOT NULL CHECK (environment_id = '' OR (${uuid("environment_id")})),
    request_id   TEXT,
    session_id   TEXT NOT NULL,
    recipient_session_id TEXT,
    type         TEXT NOT NULL CHECK (type IN ('send', 'notice')),
    text         TEXT NOT NULL,
    actor_session_id TEXT,
    actor_agent      TEXT,
    actor_title      TEXT,
    actor_environment_name TEXT,
    execution_id INTEGER,
    created_at   INTEGER NOT NULL,
    acked_at     INTEGER
  ) STRICT`,
  `CREATE INDEX outbox_environment ON outbox (environment_id, seq) WHERE acked_at IS NULL`,
  `CREATE INDEX outbox_session ON outbox (session_id)`,
  `CREATE UNIQUE INDEX outbox_request ON outbox (session_id, request_id) WHERE request_id IS NOT NULL AND type = 'send'`,
]

const sharedProjections = [
  `CREATE TABLE project (
    id          TEXT PRIMARY KEY,
    directory   TEXT UNIQUE,
    archived_at INTEGER
  ) STRICT`,
  `CREATE TABLE project_repository (
    project_id TEXT NOT NULL,
    path       TEXT NOT NULL UNIQUE,
    url        TEXT
  ) STRICT`,
  `CREATE INDEX project_repository_project ON project_repository (project_id)`,
  `CREATE TABLE process (
    session_id           TEXT NOT NULL,
    id                   INTEGER NOT NULL,
    harness              TEXT NOT NULL,
    provider             TEXT,
    model                TEXT,
    routing              TEXT,
    runtime              TEXT NOT NULL,
    terminal             TEXT,
    pid                  INTEGER,
    integration_version  TEXT,
    integration_protocol INTEGER,
    harness_session_id   TEXT,
    started_at           INTEGER NOT NULL,
    placed_at            INTEGER,
    ready_at             INTEGER,
    ended_at             INTEGER,
    end_reason           TEXT,
    PRIMARY KEY (session_id, id)
  ) STRICT`,
  `CREATE INDEX process_live ON process (session_id) WHERE ended_at IS NULL`,
  `CREATE INDEX process_terminal ON process (runtime, terminal) WHERE ended_at IS NULL AND terminal IS NOT NULL`,
  EXECUTION_TABLE,
  `CREATE UNIQUE INDEX execution_open ON execution (session_id) WHERE owner = 1`,
  `CREATE TABLE issue (
    id         TEXT    PRIMARY KEY,
    project_id TEXT    NOT NULL,
    number     INTEGER NOT NULL,
    title      TEXT    NOT NULL,
    status     TEXT    NOT NULL CHECK (status IN (
                 'backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done', 'canceled'
               )),
    sessions   TEXT    NOT NULL DEFAULT '[]',
    artifacts  TEXT    NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (project_id, number)
  ) STRICT`,
  `CREATE INDEX issue_board ON issue (project_id, status, number)`,
  `CREATE TABLE attention (
    id          TEXT    PRIMARY KEY,
    project_id  TEXT    NOT NULL,
    session_id  TEXT,
    issue_id    TEXT,
    summary     TEXT    NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    resolved_at INTEGER,
    ui_type TEXT CHECK (ui_type IN ('a2ui')),
    ui_source TEXT
  ) STRICT`,
  `CREATE INDEX attention_open ON attention (project_id, updated_at DESC, id DESC) WHERE resolved_at IS NULL`,
  `CREATE INDEX attention_session_open ON attention (session_id) WHERE resolved_at IS NULL AND session_id IS NOT NULL`,
  `CREATE INDEX attention_issue_open ON attention (issue_id) WHERE resolved_at IS NULL AND issue_id IS NOT NULL`,
]

export const BEFORE_GUEST_SCHEMA = [...sharedProjections, ...ENVIRONMENT_SCHEMA]

export const PROJECTION_SCHEMA = [
  ...BEFORE_GUEST_SCHEMA.map((statement) => (statement === SSH_ENVIRONMENT_TABLE ? ENVIRONMENT_TABLE : statement)),
  GUEST_TABLE,
]

export const BASELINE_PROJECTION_SCHEMA = [
  ...sharedProjections.map((statement) => (statement === EXECUTION_TABLE ? SUCCEEDED_EXECUTION_TABLE : statement)),
  ...BASELINE_ENVIRONMENT_SCHEMA,
]

export const AUTOMATION_SCHEMA = [
  `CREATE TABLE automation (
    id               TEXT PRIMARY KEY,
    project_id       TEXT NOT NULL,
    actor_type       TEXT NOT NULL CHECK (actor_type IN ('session', 'user')),
    actor_session_id TEXT,
    name             TEXT NOT NULL,
    trigger          TEXT NOT NULL,
    time_zone        TEXT NOT NULL,
    action           TEXT NOT NULL,
    target           TEXT,
    status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'done')),
    next_due_at      INTEGER,
    expires_at       INTEGER,
    run_count        INTEGER NOT NULL DEFAULT 0 CHECK (run_count >= 0),
    failures         INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
    last_run_at      INTEGER,
    last_message_id  TEXT,
    last_outcome     TEXT CHECK (last_outcome IN ('fired', 'late', 'skipped', 'disabled', 'failed', 'expired')),
    last_output      TEXT,
    retry_at         INTEGER,
    state            TEXT,
    event_position   TEXT,
    time_created     INTEGER NOT NULL,
    time_updated     INTEGER NOT NULL
  ) STRICT`,
  `CREATE INDEX automation_project ON automation (project_id)`,
  `CREATE INDEX automation_session ON automation (actor_session_id) WHERE actor_session_id IS NOT NULL`,
  `CREATE INDEX automation_active_due ON automation (next_due_at) WHERE status = 'active'`,
]

export const PROJECTION_TABLES = {
  project: "id",
  project_repository: "path",
  session: "id",
  session_edge: "from_environment_id, from_session_id, to_environment_id, to_session_id",
  unresolved_edge: "from_session_id, to_machine_id, to_session_id",
  process: "session_id, id",
  execution: "session_id, id",
  inbox: "recipient_session_id, id",
  environment: "environment_id",
  guest: "environment_id",
  remote: "id",
  outbox: "id",
  issue: "id",
  attention: "id",
} as const
