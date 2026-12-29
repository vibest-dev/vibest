import type { Environment } from "@vibest/schema/environment"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

import { BASELINE_MIGRATIONS } from "../src/database/schema.sql.ts"

const hex = (length: number) => "[0-9a-f]".repeat(length)

const uuid = (column: string) =>
  `instr(${column}, char(0)) = 0 AND ${column} GLOB '${hex(8)}-${hex(4)}-4${hex(3)}-[89ab]${hex(3)}-${hex(12)}'`

const LOG_TABLES = [
  `PRAGMA application_id = 1986617957`,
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
  `CREATE TRIGGER event_no_update BEFORE UPDATE ON event
    BEGIN SELECT RAISE(ABORT, 'event is append-only'); END`,
  `CREATE TRIGGER event_no_delete BEFORE DELETE ON event
    BEGIN SELECT RAISE(ABORT, 'event is append-only'); END`,
]

const sharedTables = (outcomes: string) => [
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
  `CREATE TABLE execution (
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
  ) STRICT`,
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

const MACHINE_TABLES = [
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
  `CREATE INDEX session_waiting ON session (created_at) WHERE ended_at IS NULL`,
  `CREATE TABLE session_edge (
    from_session_id TEXT NOT NULL,
    to_machine_id   TEXT NOT NULL DEFAULT '',
    to_session_id   TEXT NOT NULL,
    PRIMARY KEY (from_session_id, to_machine_id, to_session_id)
  ) STRICT`,
  `CREATE INDEX session_edge_to ON session_edge (to_machine_id, to_session_id)`,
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
  `CREATE INDEX outbox_machine ON outbox (machine_id, seq) WHERE acked_at IS NULL`,
  `CREATE INDEX outbox_session ON outbox (session_id)`,
]

const ENVIRONMENT_TABLES = [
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
  `CREATE TABLE environment (
    environment_id TEXT PRIMARY KEY CHECK (${uuid("environment_id")}),
    name         TEXT NOT NULL,
    target       TEXT NOT NULL,
    connected_at INTEGER NOT NULL,
    created_at   INTEGER NOT NULL
  ) STRICT`,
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

const GUEST_TABLES = [
  `ALTER TABLE environment ADD COLUMN public_key TEXT`,
  `CREATE TABLE guest (
    environment_id TEXT PRIMARY KEY,
    public_key     TEXT NOT NULL UNIQUE,
    name           TEXT NOT NULL,
    created_at     INTEGER NOT NULL
  ) STRICT`,
]

const WORKFLOW_TABLES = [
  `ALTER TABLE session ADD COLUMN needs_look INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE workflow_run (
    id                 TEXT PRIMARY KEY,
    creator_session_id TEXT NOT NULL,
    code               TEXT NOT NULL,
    status             TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'stopped')),
    output             TEXT,
    error              TEXT,
    time_created       INTEGER NOT NULL,
    time_updated       INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE workflow_step (
    id              TEXT PRIMARY KEY,
    workflow_run_id TEXT NOT NULL,
    key             TEXT NOT NULL,
    session_id      TEXT,
    output_schema   TEXT,
    status          TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'stopped')),
    output          TEXT,
    error           TEXT,
    time_created    INTEGER NOT NULL,
    time_updated    INTEGER NOT NULL
  ) STRICT`,
  `CREATE UNIQUE INDEX workflow_step_key ON workflow_step (workflow_run_id, key)`,
  `CREATE INDEX workflow_step_session ON workflow_step (session_id)`,
]

const DEVICE_TABLES = [
  `CREATE TABLE device (
    id         TEXT PRIMARY KEY,
    public_key TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    used_at    INTEGER NOT NULL
  ) STRICT`,
]

const AUTOMATION_TABLES = [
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

const SUCCEEDED = "'succeeded', 'failed', 'interrupted', 'lost', 'not_started'"
const COMPLETED = "'completed', 'failed', 'interrupted', 'lost', 'not_started'"

export const RELEASED = {
  "0.0.2-beta.17": {
    tables: [...LOG_TABLES, ...sharedTables(SUCCEEDED), ...MACHINE_TABLES, ...AUTOMATION_TABLES],
    migrations: [],
  },
  "0.0.4-beta.1": {
    tables: [...LOG_TABLES, ...sharedTables(SUCCEEDED), ...ENVIRONMENT_TABLES, ...AUTOMATION_TABLES],
    migrations: ["20261213000000_environment"],
  },
  "0.0.4-beta.2": {
    tables: [...LOG_TABLES, ...sharedTables(COMPLETED), ...ENVIRONMENT_TABLES, ...AUTOMATION_TABLES],
    migrations: ["20261213000000_environment", "20261214000000_execution_completed"],
  },
  "0.0.5": {
    tables: [...LOG_TABLES, ...sharedTables(COMPLETED), ...ENVIRONMENT_TABLES, ...GUEST_TABLES, ...AUTOMATION_TABLES],
    migrations: ["20261213000000_environment", "20261214000000_execution_completed", "20261222000000_guest"],
  },
  "0.0.7": {
    tables: [
      ...LOG_TABLES,
      ...sharedTables(COMPLETED),
      ...ENVIRONMENT_TABLES,
      ...GUEST_TABLES,
      ...WORKFLOW_TABLES,
      ...AUTOMATION_TABLES,
    ],
    migrations: [
      "20261213000000_environment",
      "20261214000000_execution_completed",
      "20261222000000_guest",
      "20261223000000_session_needs_look",
      "20261225000000_workflow",
    ],
  },
  "0.0.12": {
    tables: [
      ...LOG_TABLES,
      ...sharedTables(COMPLETED),
      ...ENVIRONMENT_TABLES,
      ...GUEST_TABLES,
      ...WORKFLOW_TABLES,
      ...DEVICE_TABLES,
      ...AUTOMATION_TABLES,
    ],
    migrations: [
      "20261213000000_environment",
      "20261214000000_execution_completed",
      "20261222000000_guest",
      "20261223000000_session_needs_look",
      "20261225000000_workflow",
      "20261227000000_device",
    ],
  },
} as const

export const installReleased = (release: keyof typeof RELEASED, environmentId: Environment.Id) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { tables, migrations } = RELEASED[release]

    for (const ddl of tables) yield* sql.unsafe(ddl)

    for (const id of [...BASELINE_MIGRATIONS, ...migrations]) yield* sql`INSERT INTO migration VALUES (${id}, 1)`
    yield* sql`INSERT INTO kv VALUES ('event_log', 'log')`

    if (migrations.length > 0) yield* sql`INSERT INTO kv VALUES ('environment_id', ${environmentId})`

    return sql
  })
