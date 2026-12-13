import type { Environment } from "@vibest/schema/environment"
import { ID, SessionId } from "@vibest/schema/id"
import { Effect, Schema } from "effect"
import type { SqlClient, SqlError } from "effect/sql"

import type { Migration } from "../migration.ts"
import { DatabaseOpenFailed, ENVIRONMENT_MIGRATION_ID, ENVIRONMENT_SCHEMA } from "../schema.sql.ts"
import { historicalEdge, type HistoricalEdge, historicalInbox, historicalIssueSessions } from "./environment-history.ts"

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
  id: ENVIRONMENT_MIGRATION_ID,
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
