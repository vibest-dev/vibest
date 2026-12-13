import type { Environment } from "@vibest/schema/environment"
import { ID, SessionId } from "@vibest/schema/id"
import { Effect, Schema } from "effect"
import type { SqlClient, Statement } from "effect/sql"

const fullId = Schema.is(SessionId)

export const historicalIssueSessions = (
  sql: SqlClient.SqlClient,
  projectId: string,
  refs: ReadonlyArray<string>,
  localId: Environment.Id,
) =>
  Effect.gen(function* () {
    const rows = yield* sql<{ id: string }>`SELECT id FROM session WHERE project_id = ${projectId}
    AND id IN (SELECT value FROM json_each(${JSON.stringify(refs)}))`

    const local = new Set(rows.map((row) => row.id))

    return refs.map((sessionId) => {
      const slash = sessionId.indexOf("/")

      if (slash >= 0) return { unresolved: { name: sessionId.slice(0, slash), sessionId: sessionId.slice(slash + 1) } }

      if (fullId(sessionId) && local.has(sessionId)) return { environmentId: localId, sessionId }

      return { unresolved: { sessionId } }
    })
  })

const source = (
  sql: SqlClient.SqlClient,
  localId: Environment.Id,
  type: Statement.Fragment,
  sender: Statement.Fragment,
  label: Statement.Fragment,
  transfer: Statement.Fragment,
) => sql`CASE
    WHEN ${transfer} IS NOT NULL OR ${label} IS NOT NULL THEN NULL
    WHEN ${type} <> 'session' OR EXISTS (SELECT 1 FROM session s WHERE s.id = ${sender}) THEN ${localId}
    END`

export const historicalSource = (
  sql: SqlClient.SqlClient,
  localId: Environment.Id,
  sender: { readonly type: string; readonly sessionId?: string | undefined; readonly machine?: string | undefined },
  transferId?: string,
) =>
  sql<{ owner: string | null }>`SELECT ${source(
    sql,
    localId,
    sql`${sender.type}`,
    sql`${sender.sessionId ?? null}`,
    sql`${sender.machine ?? null}`,
    sql`${transferId ?? null}`,
  )} AS owner`.pipe(Effect.map(([row]) => row!.owner))

export const historicalInbox = (sql: SqlClient.SqlClient, localId: Environment.Id, sessionId?: string) =>
  Effect.gen(function* () {
    if (sessionId === undefined)
      yield* sql`UPDATE inbox SET source_environment_id = ${source(
        sql,
        localId,
        sql`sender_type`,
        sql`sender_session_id`,
        sql`sender_environment_name`,
        sql`transfer_id`,
      )}`

    const owner = sql`CASE
      WHEN i.transfer_id IS NOT NULL THEN NULL
      WHEN s.parent_session_id IS NOT NULL AND i.sender_type = 'session' AND i.sender_session_id = s.parent_session_id
        AND s.origin_environment_id IS NULL THEN ${localId}
      WHEN s.parent_session_id IS NULL AND s.origin_environment_id IS NOT NULL AND
          ((i.sender_type = 'session' AND i.sender_session_id = s.origin_session_id)
           OR (i.sender_type = 'user' AND s.origin_session_id IS NULL)) THEN s.origin_environment_id
      WHEN s.parent_session_id IS NULL AND s.origin_environment_id IS NULL AND i.sender_type = 'user' THEN ${localId}
      END`

    yield* sql`UPDATE inbox AS i SET source_environment_id = ${owner},
      run_project_id = CASE WHEN i.request_id IS NOT NULL THEN s.project_id END,
      request_id = CASE WHEN ${owner} = s.origin_environment_id
          AND substr(i.request_id, 1, 37) = s.origin_environment_id || ':'
        THEN CAST(substr(CAST(i.request_id AS BLOB), 38) AS TEXT) ELSE i.request_id END
      FROM session AS s WHERE i.recipient_session_id = s.id AND i.id = s.message_id
        ${sessionId === undefined ? sql`` : sql`AND s.id = ${sessionId}`}`
  })

export type HistoricalEdge = {
  readonly fromSessionId: string
  readonly toMachineId: string
  readonly toSessionId: string
}

export const historicalEdge = (
  sql: SqlClient.SqlClient,
  localId: Environment.Id,
  { fromSessionId: from, toMachineId: peer, toSessionId: to }: HistoricalEdge,
  eventId?: string,
) =>
  Effect.gen(function* () {
    if (!fullId(from) || !fullId(to)) return false

    if (peer !== "")
      return peer !== localId && ID.test(peer) && (yield* sql`SELECT 1 FROM session WHERE id = ${from}`).length > 0

    if (from === to) return false

    const links = yield* sql`SELECT 1 FROM session child
    JOIN session parent ON parent.id = child.parent_session_id
    JOIN event c INDEXED BY event_aggregate_type_seq ON c.aggregate_id = child.id AND c.type IN ('session.created.1','session.created.2','session.created.3')
    JOIN event a ON a.position = c.position + 1 AND a.aggregate_id = parent.id
    JOIN event link ON link.position = c.position + CASE WHEN parent.id = ${from} THEN 1 ELSE 2 END
      AND link.aggregate_id = ${from}
    WHERE child.id IN (${from}, ${to}) AND parent.id IN (${from}, ${to})
      AND c.created = child.created_at AND c.created = a.created AND c.created = link.created
      AND c.data ->> 'sessionId' = child.id AND coalesce(c.data ->> 'parentSessionId', c.data ->> 'parent') = parent.id
      AND a.type IN ('session.linked.1','session.linked.2','session.linked.3') AND link.type = a.type
      AND a.data ->> 'sessionId' = parent.id AND coalesce(a.data ->> 'toSessionId', a.data ->> 'to') = child.id
      AND link.data ->> 'sessionId' = ${from} AND coalesce(link.data ->> 'toSessionId', link.data ->> 'to') = ${to}
      AND coalesce(a.data ->> 'remote', a.data ->> 'toMachineId', link.data ->> 'remote', link.data ->> 'toMachineId') IS NULL
      AND a.data ->> 'actor' IS NULL AND link.data ->> 'actor' IS NULL
      AND ${
        eventId !== undefined
          ? sql`link.id = ${eventId}`
          : sql`NOT EXISTS (SELECT 1 FROM event u INDEXED BY event_aggregate_type_seq WHERE u.aggregate_id = ${from}
            AND u.type IN ('session.unlinked.1','session.unlinked.2','session.unlinked.3') AND u.position > link.position
            AND coalesce(u.data ->> 'toSessionId', u.data ->> 'to') = ${to}
            AND coalesce(u.data ->> 'remote', u.data ->> 'toMachineId') IS NULL)`
      }
    LIMIT 1`

    return links.length > 0
  })

export const historicalRegistration = (sql: SqlClient.SqlClient, id: string, name: string) =>
  sql`(SELECT coalesce(e.data ->> 'machineId', e.data ->> 'remote') FROM event e
      WHERE e.aggregate_id=${name} AND e.type IN ('machine.added.1','machine.added.2','machine.added.3','machine.removed.1')
        AND e.position < (SELECT position FROM event WHERE id=${id}) ORDER BY e.position DESC LIMIT 1)`

export const structuredOutboxItem = (
  sql: SqlClient.SqlClient,
  destination: Statement.Fragment,
  seq: Statement.Fragment,
  item: Statement.Fragment,
) =>
  sql`EXISTS (SELECT 1 FROM event e WHERE e.aggregate_id=${destination} AND e.seq=${seq}
   AND e.type='remote.outbox.queued.4' AND e.data ->> 'itemId'=${item})`
