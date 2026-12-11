import { shellQuote } from "@vibest/schema/layout"
import { Effect, Schema } from "effect"
import { SqlClient } from "effect/sql"

export const APPLICATION_ID = 0x76696265

export const MIGRATION_TABLE = "migration"

export const AUTOMATION_MIGRATION_ID = "20261125000000_automation"

export const OPENCODE_IDS_MIGRATION_ID = "20261129000000_opencode_ids"

export const TASK_ATTENTION_MIGRATION_ID = "20261129000001_task_attention"

export const PROJECT_ID_MIGRATION_ID = "20261130000000_project_id"

export const PROJECT_ARCHIVE_MIGRATION_ID = "20261130000001_project_archive"

export const ISSUE_MIGRATION_ID = "20261203000000_issue"

export const INBOX_STEER_MIGRATION_ID = "20261204000000_inbox_steer"
export const SESSION_CHOICE_MIGRATION_ID = "20261204000000_session_choice"
export const EVENT_LOG_MIGRATION_ID = "20261208000000_event_log"
export const AUTOMATION_FOLDER_MIGRATION_ID = "20261209000000_automation_folder"
export const ONE_MACHINE_MIGRATION_ID = "20261209000001_one_machine"
export const VOCABULARY_MIGRATION_ID = "20261209000002_vocabulary"
export const ACTOR_MIGRATION_ID = "20261209000003_actor"
export const ACTOR_NAMES_MIGRATION_ID = "20261210000000_actor_names"
export const STORED_NAMES_MIGRATION_ID = "20261210000001_stored_names"
export const AUTOMATION_TARGET_MIGRATION_ID = "20261210000002_automation_target"
export const EVENT_NO_DELETE_MIGRATION_ID = "20261210000003_event_no_delete"
export const ATTENTION_UI_MIGRATION_ID = "20261210000004_attention_ui"

export const KNOWN_MIGRATIONS: ReadonlySet<string> = new Set([
  AUTOMATION_MIGRATION_ID,
  OPENCODE_IDS_MIGRATION_ID,
  TASK_ATTENTION_MIGRATION_ID,
  PROJECT_ID_MIGRATION_ID,
  PROJECT_ARCHIVE_MIGRATION_ID,
  ISSUE_MIGRATION_ID,
  INBOX_STEER_MIGRATION_ID,
  SESSION_CHOICE_MIGRATION_ID,
  EVENT_LOG_MIGRATION_ID,
  AUTOMATION_FOLDER_MIGRATION_ID,
  ONE_MACHINE_MIGRATION_ID,
  VOCABULARY_MIGRATION_ID,
  ACTOR_MIGRATION_ID,
  ACTOR_NAMES_MIGRATION_ID,
  STORED_NAMES_MIGRATION_ID,
  AUTOMATION_TARGET_MIGRATION_ID,
  EVENT_NO_DELETE_MIGRATION_ID,
  ATTENTION_UI_MIGRATION_ID,
])

export const OUTBOX_MACHINE_INDEX = `CREATE INDEX outbox_machine ON outbox (machine_id, seq) WHERE acked_at IS NULL`

export const APPEND_ONLY_TRIGGER = `CREATE TRIGGER event_no_update BEFORE UPDATE ON event
    BEGIN SELECT RAISE(ABORT, 'event is append-only'); END`

export const NO_DELETE_TRIGGER = `CREATE TRIGGER event_no_delete BEFORE DELETE ON event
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
  NO_DELETE_TRIGGER,
]

const objectsOf = (schema: ReadonlyArray<string>) =>
  schema.flatMap((statement) => {
    const found = /^CREATE (?:UNIQUE )?(TABLE|INDEX|TRIGGER) (\w+)/.exec(statement)

    return found ? [{ type: found[1]!.toLowerCase(), name: found[2]! }] : []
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
  file: Schema.optional(Schema.String),
}) {
  override get message() {
    const file = this.file ?? "vibest.db"

    if (this.unknownMigration !== undefined)
      return `${file} was migrated by a newer vibest (migration ${this.unknownMigration}): run vibest upgrade`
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

const boardSchema = (applied: ReadonlySet<string>) =>
  applied.has(ISSUE_MIGRATION_ID)
    ? ISSUE_ATTENTION_SCHEMA
    : applied.has(TASK_ATTENTION_MIGRATION_ID)
      ? TASK_ATTENTION_SCHEMA
      : []

export const inspectSchema = (knownMigrations: ReadonlySet<string> = KNOWN_MIGRATIONS) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql.unsafe<{ type: string; name: string }>("SELECT type, name FROM sqlite_master")

    if (rows.length === 0) return "empty" as const
    const applicationId = (yield* sql<{ applicationId: number }>`PRAGMA application_id`)[0]?.applicationId ?? 0
    const userVersion = (yield* sql<{ userVersion: number }>`PRAGMA user_version`)[0]?.userVersion ?? 0
    const has = (type: string, name: string) => rows.some((row) => row.type === type && row.name === name)

    if (applicationId !== APPLICATION_ID) return yield* mismatch(userVersion, applicationId)

    if (!has("table", MIGRATION_TABLE))
      return yield* new SchemaMismatch({ version: userVersion, applicationId, older: true })

    if (has("table", "meta") || !has("table", "event_sequence") || !has("table", "kv"))
      return yield* new SchemaMismatch({ version: userVersion, applicationId, older: true })

    const applied = yield* sql<{ id: string }>`SELECT id FROM migration`
    const unknown = applied.find((row) => !knownMigrations.has(row.id))

    if (unknown !== undefined)
      return yield* new SchemaMismatch({ version: userVersion, applicationId, unknownMigration: unknown.id })

    const appliedSet = new Set(applied.map((row) => row.id))

    const expected = [
      ...LOG_SCHEMA.filter(
        (statement) => appliedSet.has(EVENT_NO_DELETE_MIGRATION_ID) || statement !== NO_DELETE_TRIGGER,
      ),
      ...CORE_PROJECTION_SCHEMA.filter(
        (statement) =>
          (appliedSet.has(SESSION_CHOICE_MIGRATION_ID) || statement !== SESSION_WAITING_INDEX) &&
          (appliedSet.has(STORED_NAMES_MIGRATION_ID) || statement !== OUTBOX_MACHINE_INDEX),
      ),
      ...boardSchema(appliedSet),
      ...(appliedSet.has(AUTOMATION_MIGRATION_ID) ? AUTOMATION_SCHEMA : []),
    ]

    const absent = objectsOf(expected).find((object) => !has(object.type, object.name))

    if (absent !== undefined) return yield* mismatch(userVersion, applicationId, `missing ${absent.name}`)

    return "ready" as const
  })

export const objectCount = SqlClient.SqlClient.pipe(
  Effect.flatMap((sql) => sql<{ n: number }>`SELECT count(*) AS n FROM sqlite_master`),
  Effect.map((rows) => rows[0]?.n ?? 0),
)

export const PROJECT_TABLE = `CREATE TABLE project (
    id          TEXT PRIMARY KEY,
    directory   TEXT UNIQUE,
    archived_at INTEGER
  ) STRICT`

export const SESSION_WAITING_INDEX = `CREATE INDEX session_waiting ON session (created_at) WHERE ended_at IS NULL`

export const PROCESS_LIVE_INDEX = `CREATE INDEX process_live ON process (session_id) WHERE ended_at IS NULL`

export const CORE_PROJECTION_SCHEMA = [
  PROJECT_TABLE,
  `CREATE TABLE project_repository (
    project_id TEXT NOT NULL,
    path       TEXT NOT NULL UNIQUE,
    url        TEXT
  ) STRICT`,
  `CREATE INDEX project_repository_project ON project_repository (project_id)`,
  `CREATE TABLE session (
    id                    TEXT PRIMARY KEY,
    project_id            TEXT NOT NULL,
    parent_session_id     TEXT,
    agent                 TEXT NOT NULL,
    title                 TEXT NOT NULL,
    directory             TEXT NOT NULL,
    origin_machine_id     TEXT,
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
  `CREATE INDEX session_origin ON session (origin_machine_id, origin_project_id) WHERE origin_machine_id IS NOT NULL`,
  SESSION_WAITING_INDEX,
  `CREATE TABLE session_edge (
    from_session_id TEXT NOT NULL,
    to_machine_id   TEXT NOT NULL DEFAULT '',
    to_session_id   TEXT NOT NULL,
    PRIMARY KEY (from_session_id, to_machine_id, to_session_id)
  ) STRICT`,
  `CREATE INDEX session_edge_to ON session_edge (to_machine_id, to_session_id)`,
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
  PROCESS_LIVE_INDEX,
  `CREATE INDEX process_terminal ON process (runtime, terminal) WHERE ended_at IS NULL AND terminal IS NOT NULL`,
  `CREATE TABLE execution (
    session_id   TEXT NOT NULL,
    id           INTEGER NOT NULL,
    process_id   INTEGER,
    typed        TEXT,
    allocated_at INTEGER NOT NULL,
    started_at   INTEGER,
    outcome      TEXT CHECK (outcome IN ('succeeded', 'failed', 'interrupted', 'lost', 'not_started')),
    failure      TEXT,
    failure_kind TEXT CHECK (failure_kind IN ('limit')),
    reply        TEXT,
    ended_at     INTEGER,
    owner        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, id)
  ) STRICT`,
  `CREATE UNIQUE INDEX execution_open ON execution (session_id) WHERE owner = 1`,
  `CREATE TABLE inbox (
    recipient_session_id   TEXT    NOT NULL,
    id                     INTEGER NOT NULL,
    sender_type            TEXT    NOT NULL CHECK (sender_type IN ('session', 'plugin', 'vibest', 'user')),
    sender_session_id      TEXT,
    sender_agent           TEXT,
    sender_title           TEXT,
    sender_machine         TEXT,
    sender_plugin          TEXT,
    sender_key             TEXT    NOT NULL,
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
  `CREATE UNIQUE INDEX inbox_request ON inbox (sender_key, request_id) WHERE request_id IS NOT NULL`,
  `CREATE UNIQUE INDEX inbox_transfer ON inbox (transfer_id) WHERE transfer_id IS NOT NULL`,
  `CREATE TABLE machine (
    name         TEXT PRIMARY KEY,
    target       TEXT NOT NULL,
    machine_id   TEXT NOT NULL UNIQUE CHECK (length(machine_id) = 36),
    connected_at INTEGER NOT NULL,
    created_at   INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE remote (
    id           TEXT PRIMARY KEY CHECK (length(id) = 36),
    name         TEXT NOT NULL,
    connected_at INTEGER NOT NULL,
    calls_me     TEXT NOT NULL DEFAULT ''
  ) STRICT`,
  `CREATE TABLE outbox (
    id           TEXT PRIMARY KEY CHECK (length(id) = 36),
    seq          INTEGER NOT NULL,
    machine_id   TEXT NOT NULL,
    session_id   TEXT NOT NULL,
    recipient_session_id TEXT,
    type         TEXT NOT NULL CHECK (type IN ('send', 'notice')),
    text         TEXT NOT NULL,
    actor_session_id TEXT,
    actor_agent      TEXT,
    actor_title      TEXT,
    actor_machine    TEXT,
    execution_id INTEGER,
    created_at   INTEGER NOT NULL,
    acked_at     INTEGER
  ) STRICT`,
  OUTBOX_MACHINE_INDEX,
  `CREATE INDEX outbox_session ON outbox (session_id)`,
]

export const TASK_ATTENTION_SCHEMA = [
  `CREATE TABLE task (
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
  `CREATE INDEX task_board ON task (project_id, status, number)`,
  `CREATE TABLE attention (
    id          TEXT    PRIMARY KEY,
    project_id  TEXT    NOT NULL,
    session_id  TEXT,
    task_id     TEXT,
    summary     TEXT    NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    resolved_at INTEGER
  ) STRICT`,
  `CREATE INDEX attention_open ON attention (project_id, updated_at DESC, id DESC) WHERE resolved_at IS NULL`,
  `CREATE INDEX attention_session_open ON attention (session_id) WHERE resolved_at IS NULL AND session_id IS NOT NULL`,
  `CREATE INDEX attention_task_open ON attention (task_id) WHERE resolved_at IS NULL AND task_id IS NOT NULL`,
]

export const ATTENTION_UI_COLUMNS = ["ui_type TEXT CHECK (ui_type IN ('a2ui'))", "ui_source TEXT"]

export const ISSUE_ATTENTION_SCHEMA = [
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
    ${ATTENTION_UI_COLUMNS.join(",\n    ")}
  ) STRICT`,
  `CREATE INDEX attention_open ON attention (project_id, updated_at DESC, id DESC) WHERE resolved_at IS NULL`,
  `CREATE INDEX attention_session_open ON attention (session_id) WHERE resolved_at IS NULL AND session_id IS NOT NULL`,
  `CREATE INDEX attention_issue_open ON attention (issue_id) WHERE resolved_at IS NULL AND issue_id IS NOT NULL`,
]

export const PROJECTION_SCHEMA = [...CORE_PROJECTION_SCHEMA, ...ISSUE_ATTENTION_SCHEMA]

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
  session_edge: "from_session_id, to_machine_id, to_session_id",
  process: "session_id, id",
  execution: "session_id, id",
  inbox: "recipient_session_id, id",
  machine: "name",
  remote: "id",
  outbox: "id",
  issue: "id",
  attention: "id",
} as const
