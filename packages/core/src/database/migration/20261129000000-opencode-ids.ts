import { Event } from "@vibest/schema/event"
import { ID } from "@vibest/schema/id"
import { Identifier } from "@vibest/schema/identifier"
import { MachineEvent } from "@vibest/schema/machine-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { Clock, Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Migration } from "../migration.ts"
import { MIGRATION_TABLE, OPENCODE_IDS_MIGRATION_ID, PROJECT_TABLE } from "../schema.sql.ts"

const OPENCODE_EVENT_ID = /^evt_[0-9a-f]{12}[0-9A-Za-z]{14}$/

const OLD_ID = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|aut_[0-9a-f]{28}/g

const OLD_AUTOMATION_ID = /^aut_[0-9a-f]{28}$/

const SUFFIX_LENGTH = 14

const LEDGER_TABLES = ["event", "event_sequence", "kv", MIGRATION_TABLE]

type EventRow = {
  readonly position: number
  readonly id: string
  readonly aggregate: string
  readonly created: number
  readonly type: string
  readonly data: string
}

const suffixFor = (old: string) => old.replaceAll("-", "").slice(-SUFFIX_LENGTH)

const counted = () => {
  const counters = new Map<number, number>()

  return (at: number) => {
    const next = (counters.get(at) ?? 0) + 1
    counters.set(at, next)

    return next
  }
}

const sessionsOf = (events: ReadonlyArray<EventRow>) => {
  const found = new Map<string, { created: number; first: number }>()

  for (const event of events) {
    if (!/^(?:session|process)\./.test(event.type) || !ID.test(event.aggregate)) continue
    const seen = found.get(event.aggregate)

    if (seen === undefined) found.set(event.aggregate, { created: event.created, first: event.position })
    else if (event.type.startsWith("session.created.")) seen.created = event.created
  }

  return [...found.entries()].sort(
    ([a, x], [b, y]) => x.created - y.created || x.first - y.first || (a < b ? -1 : a > b ? 1 : 0),
  )
}

const rewriter = (ids: ReadonlyMap<string, string>) => (value: string) =>
  value.replace(OLD_ID, (old) => ids.get(old) ?? old)

const sessionIds = (events: ReadonlyArray<EventRow>) => {
  const counter = counted()

  return new Map(
    sessionsOf(events).map(([old, { created }]) => [
      old,
      `ses_${Identifier.encode(true, created, counter(created), suffixFor(old))}`,
    ]),
  )
}

const automationIds = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const ids = new Map<string, string>()
    const counter = counted()
    const exists = yield* tx`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'automation'`

    if (exists.length === 0) return ids

    const rows = yield* tx<{ id: string; created: number }>`SELECT id, time_created AS created FROM automation
      ORDER BY time_created, id`

    for (const row of rows) {
      if (!OLD_AUTOMATION_ID.test(row.id)) continue

      ids.set(row.id, `aut_${Identifier.encode(false, row.created, counter(row.created), suffixFor(row.id))}`)
    }

    return ids
  })

const rewriteLedger = (
  tx: SqlClient.SqlClient,
  events: ReadonlyArray<EventRow>,
  sessions: ReadonlyMap<string, string>,
  rewrite: (value: string) => string,
) =>
  Effect.gen(function* () {
    const counter = counted()

    const sequences = yield* tx<{ aggregate: string; seq: number }>`SELECT aggregate_id AS aggregate, seq
      FROM event_sequence`

    for (const row of sequences) {
      const next = sessions.get(row.aggregate)

      if (next !== undefined) yield* tx`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${next}, ${row.seq})`
    }

    for (const event of events) {
      const id = OPENCODE_EVENT_ID.test(event.id)
        ? event.id
        : `evt_${Identifier.encode(false, event.created, counter(event.created), suffixFor(event.id))}`

      const aggregate = sessions.get(event.aggregate) ?? event.aggregate
      const data = rewrite(event.data)

      if (id !== event.id || aggregate !== event.aggregate || data !== event.data)
        yield* tx`UPDATE event SET id = ${id}, aggregate_id = ${aggregate}, data = ${data}
          WHERE position = ${event.position}`
    }

    for (const old of sessions.keys()) yield* tx`DELETE FROM event_sequence WHERE aggregate_id = ${old}`
  })

const rewriteTables = (tx: SqlClient.SqlClient, rewrite: (value: string) => string) =>
  Effect.gen(function* () {
    const tables = yield* tx<{ name: string }>`SELECT name FROM sqlite_schema
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ${tx.in(LEDGER_TABLES)}`

    for (const { name: table } of tables) {
      const columns = yield* tx<{ name: string }>`SELECT name FROM pragma_table_info(${table}) WHERE type = 'TEXT'`

      for (const { name: column } of columns) {
        const rows = yield* tx.unsafe<{ r: number; v: string }>(
          `SELECT rowid AS r, "${column}" AS v FROM "${table}" WHERE "${column}" IS NOT NULL`,
        )

        for (const row of rows) {
          const next = rewrite(row.v)

          if (next !== row.v) yield* tx.unsafe(`UPDATE "${table}" SET "${column}" = ? WHERE rowid = ?`, [next, row.r])
        }
      }
    }
  })

const recreateProjectTable = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const rows = yield* tx<{ id: string; directory: string | null }>`SELECT id, directory FROM project`

    yield* tx`DROP TABLE project`
    yield* tx.unsafe(PROJECT_TABLE)

    for (const row of rows) yield* tx`INSERT INTO project (id, directory) VALUES (${row.id}, ${row.directory})`
  })

const appender = (tx: SqlClient.SqlClient, at: number) => {
  const ids = Identifier.make()

  return (
    aggregate: string,
    definition: { type: string; durable: { version: number } },
    data: Event.Data<typeof SessionEvent.Unlinked> | Event.Data<typeof MachineEvent.OutboxAcked>,
  ) =>
    Effect.gen(function* () {
      const [sequence] = yield* tx<{ seq: number }>`INSERT INTO event_sequence (aggregate_id, seq)
        VALUES (${aggregate}, 1) ON CONFLICT(aggregate_id) DO UPDATE SET seq = seq + 1 RETURNING seq`

      yield* tx`INSERT INTO event (id, aggregate_id, seq, created, type, data)
        VALUES (${`evt_${ids.ascending(at)}`}, ${aggregate}, ${sequence!.seq}, ${at},
          ${Event.versionedType(definition.type, definition.durable.version)}, ${JSON.stringify(data)})`
    })
}

const isOldId = (value: string | null) => value !== null && ID.test(value)

const dropUnmappedRemoteReferences = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis
    const append = appender(tx, at)

    const edges = yield* tx<{ from: string; remote: string; to: string }>`SELECT from_session_id AS "from",
      to_remote_id AS remote, to_session_id AS "to" FROM session_edge WHERE to_remote_id <> ''`

    for (const edge of edges.filter((row) => isOldId(row.to))) {
      yield* append(edge.from, SessionEvent.Unlinked, { sessionId: edge.from, to: edge.to, remote: edge.remote })
      yield* tx`DELETE FROM session_edge WHERE from_session_id = ${edge.from} AND to_remote_id = ${edge.remote}
        AND to_session_id = ${edge.to}`
    }

    const pending = yield* tx<{ id: string; remote: string; session: string; recipient: string | null }>`SELECT id,
      remote_id AS remote, session_id AS session, recipient FROM outbox WHERE acked_at IS NULL AND remote_id <> ''`

    const stuck = Map.groupBy(
      pending.filter((row) => isOldId(row.session) || isOldId(row.recipient)),
      (row) => row.remote,
    )

    for (const [remoteId, [first, ...rest]] of stuck) {
      if (first === undefined) continue

      const ids = [first.id, ...rest.map((row) => row.id)] as const
      yield* append(remoteId, MachineEvent.OutboxAcked, { remoteId, ids })
      yield* tx`UPDATE outbox SET acked_at = ${at} WHERE remote_id = ${remoteId} AND acked_at IS NULL
        AND ${tx.in("id", ids)}`
    }
  })

export const opencodeIdsMigration: Migration = {
  id: OPENCODE_IDS_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const events = yield* tx<EventRow>`SELECT position, id, aggregate_id AS aggregate, created, type, data
        FROM event ORDER BY position`

      const sessions = sessionIds(events)
      const ids = new Map([...sessions, ...(yield* automationIds(tx))])
      const rewrite = rewriter(ids)
      yield* rewriteLedger(tx, events, sessions, rewrite)
      yield* rewriteTables(tx, rewrite)
      yield* recreateProjectTable(tx)
      yield* dropUnmappedRemoteReferences(tx)
    }),
}
