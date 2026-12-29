import type { Environment } from "@vibest/schema/environment"
import { ID, SessionId } from "@vibest/schema/id"
import { Effect, Schema } from "effect"
import type { SqlClient, SqlError } from "effect/sql"

import type { Migration } from "../migration.ts"
import { DatabaseOpenFailed } from "../schema.sql.ts"
import { historicalEdge, type HistoricalEdge, historicalInbox, historicalIssueSessions } from "./environment-history.ts"

const hex = (length: number) => "[0-9a-f]".repeat(length)

export const uuid = (column: string) =>
  `instr(${column}, char(0)) = 0 AND ${column} GLOB '${hex(8)}-${hex(4)}-4${hex(3)}-[89ab]${hex(3)}-${hex(12)}'`

const ENVIRONMENT_SCHEMA = [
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

const tables = ["machine", "remote", "session", "session_edge", "inbox", "outbox"] as const

const failed = (detail: string) =>
  new DatabaseOpenFailed({
    file: "vibest.db",
    message: `Cannot migrate environment: ${detail}. Nothing was changed.`,
  })

const eachRow = <A>(
  sql: SqlClient.SqlClient,
  query: string,
  process: (row: A) => Effect.Effect<void, SqlError.SqlError | DatabaseOpenFailed>,
) =>
  Effect.gen(function* () {
    let after: number | null = null

    while (true) {
      const rows: ReadonlyArray<A & { rowid: number }> = yield* sql.unsafe<A & { rowid: number }>(
        `SELECT rowid, ${query} ${after === null ? "" : "WHERE rowid > ?"} ORDER BY rowid LIMIT 256`,
        after === null ? [] : [after],
      )

      for (const row of rows) yield* process(row)

      if (rows.length < 256) return
      after = rows[rows.length - 1]!.rowid
    }
  })

const fullId = Schema.is(SessionId)

const migrateEdges = (sql: SqlClient.SqlClient, local: Environment.Id) =>
  Effect.gen(function* () {
    let unresolvedCount = 0
    const sample: Array<HistoricalEdge> = []
    yield* eachRow<HistoricalEdge>(sql, "* FROM previous_session_edge", (edge) =>
      Effect.gen(function* () {
        const { fromSessionId: from, toMachineId: peer, toSessionId: to } = edge

        if (yield* historicalEdge(sql, local, edge)) {
          yield* sql`INSERT INTO session_edge VALUES (${local}, ${from}, ${peer || local}, ${to})`

          return
        }

        yield* sql`INSERT INTO unresolved_edge VALUES (${from}, ${peer}, ${to})`
        unresolvedCount++

        if (sample.length < 5 && fullId(from) && fullId(to) && (peer === "" || ID.test(peer)))
          sample.push({ fromSessionId: from, toMachineId: peer, toSessionId: to })
      }),
    )

    if (unresolvedCount > 0)
      yield* sql.afterCommit(
        Effect.logWarning(
          "Environment migration preserved links in unresolved_edge without granting access. Verify both owners before re-linking with vibest session link <from> --to <to>.",
          { unresolvedCount, sample },
        ),
      )
  })

const decodeSessions = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.String)))

const migrateIssues = (sql: SqlClient.SqlClient, local: Environment.Id) =>
  eachRow<{ id: string; projectId: string; sessions: string }>(sql, "id, project_id, sessions FROM issue", (row) =>
    Effect.gen(function* () {
      const refs = yield* decodeSessions(row.sessions).pipe(Effect.mapError(() => failed("invalid issue sessions")))
      const sessions = yield* historicalIssueSessions(sql, row.projectId, refs, local)
      yield* sql`UPDATE issue SET sessions = ${JSON.stringify(sessions)} WHERE id = ${row.id}`
    }),
  )

const verifyCopies = (sql: SqlClient.SqlClient, local: Environment.Id) =>
  Effect.gen(function* () {
    const [difference] = yield* sql`SELECT 1 WHERE
    EXISTS (SELECT rowid, * FROM previous_session EXCEPT SELECT rowid, * FROM session)
    OR EXISTS (SELECT rowid, * FROM previous_remote EXCEPT SELECT rowid, * FROM remote)
    OR EXISTS (SELECT rowid, * FROM previous_machine EXCEPT
      SELECT rowid, name, target, environment_id, connected_at, created_at FROM environment)
    OR EXISTS (SELECT rowid, * FROM previous_outbox EXCEPT
      SELECT rowid, id, seq, environment_id, session_id, recipient_session_id, type, text, actor_session_id,
        actor_agent, actor_title, actor_environment_name, execution_id, created_at, acked_at FROM outbox)
    OR EXISTS (SELECT rowid, * FROM previous_inbox EXCEPT
      SELECT rowid, recipient_session_id, id, sender_type, sender_session_id, sender_agent, sender_title,
        sender_environment_name, sender_plugin, CASE sender_type
          WHEN 'session' THEN coalesce(sender_environment_name, '') || '/' || sender_session_id
          WHEN 'plugin' THEN 'plugin:' || sender_plugin ELSE sender_type END,
        about_session_id, text, request_id, transfer_id, status, sender_execution_id,
        recipient_execution_id, enqueued_at, delivery FROM inbox)
    OR (SELECT count(*) FROM previous_session_edge) <> (SELECT count(*) FROM session_edge) + (SELECT count(*) FROM unresolved_edge)
    OR EXISTS (SELECT * FROM previous_session_edge EXCEPT SELECT * FROM (
      SELECT from_session_id, CASE WHEN to_environment_id = ${local} THEN '' ELSE to_environment_id END, to_session_id
        FROM session_edge WHERE from_environment_id = ${local}
      UNION ALL SELECT * FROM unresolved_edge))`

    if (difference) return yield* failed("working rows differ")
  })

export const environmentMigration: Migration = {
  id: "20261213000000_environment",
  up: (sql, local) =>
    Effect.gen(function* () {
      yield* sql`INSERT INTO kv (key, value) VALUES ('environment_id', ${local})`

      for (const table of tables) yield* sql.unsafe(`ALTER TABLE ${table} RENAME TO previous_${table}`)

      for (const ddl of ENVIRONMENT_SCHEMA) if (ddl.startsWith("CREATE TABLE")) yield* sql.unsafe(ddl)

      yield* sql`INSERT INTO environment (rowid, name, target, environment_id, connected_at, created_at)
      SELECT rowid, name, target, machine_id, connected_at, created_at FROM previous_machine`
      yield* sql`INSERT INTO remote (rowid, id, name, connected_at, calls_me) SELECT rowid, * FROM previous_remote`
      yield* sql`INSERT INTO session (rowid, id, project_id, parent_session_id, agent, title, directory,
        origin_environment_id, origin_project_id, origin_session_id, created_at, ended_at, process_id, active_at,
        message_id, harness, provider, model, runtime) SELECT rowid, * FROM previous_session`
      yield* sql`INSERT INTO outbox (rowid, id, seq, environment_id, session_id, recipient_session_id, type, text,
        actor_session_id, actor_agent, actor_title, actor_environment_name, execution_id, created_at, acked_at, request_id)
      SELECT rowid, *, CASE WHEN type = 'send' THEN id END FROM previous_outbox`
      yield* sql`INSERT INTO inbox (rowid, recipient_session_id, id, sender_type, sender_session_id, sender_agent,
        sender_title, sender_environment_name, sender_plugin, about_session_id, text, request_id, transfer_id,
        status, sender_execution_id, recipient_execution_id, enqueued_at, delivery)
      SELECT rowid, recipient_session_id, id, sender_type, sender_session_id, sender_agent, sender_title,
        sender_machine, sender_plugin, about_session_id, text, request_id, transfer_id, status, sender_execution_id,
        recipient_execution_id, enqueued_at, delivery FROM previous_inbox`
      yield* migrateEdges(sql, local)
      yield* verifyCopies(sql, local)
      yield* historicalInbox(sql, local)
      yield* migrateIssues(sql, local)

      for (const table of tables) yield* sql.unsafe(`DROP TABLE previous_${table}`)

      for (const ddl of ENVIRONMENT_SCHEMA) if (!ddl.startsWith("CREATE TABLE")) yield* sql.unsafe(ddl)
      const [result] = yield* sql<{ integrityCheck: string }>`PRAGMA integrity_check`

      if (result?.integrityCheck !== "ok" || (yield* sql`PRAGMA foreign_key_check`).length > 0)
        return yield* failed("SQLite integrity check failed")
    }),
}
