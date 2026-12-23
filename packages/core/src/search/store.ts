import type { Search } from "@vibest/schema/search"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { PlatformNode } from "../effect/platform.ts"

export * as SearchStore from "./store.ts"

const LAYOUT = 1

const TABLES = [
  "DROP TABLE IF EXISTS said",
  "DROP TABLE IF EXISTS said_text",
  `CREATE TABLE said (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, message_id TEXT NOT NULL,
    said_by TEXT NOT NULL, said_at INTEGER NOT NULL)`,
  "CREATE INDEX said_session ON said (session_id)",
  "CREATE INDEX said_time ON said (said_at)",
  "CREATE VIRTUAL TABLE said_text USING fts5 (text, tokenize = 'trigram', detail = none)",
  `PRAGMA user_version = ${LAYOUT}`,
]

const CANDIDATES = 200

const RUN = 3

export interface Said {
  readonly messageId: string
  readonly saidBy: Search.Speaker
  readonly saidAt: number
  readonly text: string
}

export interface Place {
  readonly id: number
  readonly messageId: string
}

const runsOf = (query: string) => {
  const characters = [...query]

  return [...new Set(characters.slice(RUN - 1).map((_, at) => characters.slice(at, at + RUN).join("")))]
}

const matchOf = (runs: ReadonlyArray<string>) => runs.map((run) => `"${run.replaceAll('"', '""')}"`).join(" AND ")

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql.unsafe("PRAGMA journal_mode = WAL")
  yield* sql.unsafe("PRAGMA synchronous = NORMAL")

  const [stored] = yield* sql.unsafe<{ userVersion: number }>("PRAGMA user_version")

  if (stored?.userVersion !== LAYOUT)
    yield* sql.withTransaction(Effect.forEach(TABLES, (statement) => sql.unsafe(statement), { discard: true }))

  const candidates = (query: string, seen: ReadonlyArray<string>) => {
    const runs = runsOf(query)

    return sql<{ id: number; sessionId: string }>`SELECT s.id, s.session_id
      FROM said s CROSS JOIN said_text t ON t.rowid = s.id
      WHERE s.session_id NOT IN (SELECT value FROM json_each(${JSON.stringify(seen)}))
        ${runs.length === 0 ? sql`` : sql`AND +s.id IN (SELECT rowid FROM said_text WHERE said_text MATCH ${matchOf(runs)})`}
        AND instr(lower(t.text), lower(${query})) > 0
      ORDER BY s.said_at DESC, s.id DESC LIMIT ${CANDIDATES}`
  }

  return {
    sessions: sql<{ sessionId: string }>`SELECT DISTINCT session_id FROM said`.pipe(
      Effect.map((rows) => rows.map((row) => row.sessionId)),
      Effect.orDie,
    ),

    last: Effect.fn("SearchStore.last")((sessionId: string) =>
      sql<Place>`SELECT id, message_id FROM said WHERE session_id = ${sessionId} ORDER BY id DESC LIMIT 1`.pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      ),
    ),

    replace: Effect.fn("SearchStore.replace")((sessionId: string, from: number, said: ReadonlyArray<Said>) =>
      Effect.gen(function* () {
        const old = sql`SELECT id FROM said WHERE session_id = ${sessionId} AND id >= ${from}`

        yield* sql`DELETE FROM said_text WHERE rowid IN (${old})`
        yield* sql`DELETE FROM said WHERE id IN (${old})`

        for (const { messageId, saidBy, saidAt, text } of said) {
          const [row] = yield* sql<{ id: number }>`INSERT INTO said (session_id, message_id, said_by, said_at)
            VALUES (${sessionId}, ${messageId}, ${saidBy}, ${saidAt}) RETURNING id`

          yield* sql`INSERT INTO said_text (rowid, text) VALUES (${row!.id}, ${text})`
        }
      }).pipe(sql.withTransaction, Effect.orDie),
    ),

    newest: Effect.fn("SearchStore.newest")((query: string, sessions: number) =>
      Effect.gen(function* () {
        const newest = new Map<string, number>()

        while (newest.size < sessions) {
          const rows = yield* candidates(query, [...newest.keys()])

          if (rows.length === 0) break

          for (const row of rows) if (!newest.has(row.sessionId)) newest.set(row.sessionId, row.id)
        }

        return yield* sql<Said & { readonly sessionId: string }>`SELECT s.session_id, s.message_id, s.said_by,
            s.said_at, t.text
          FROM said s JOIN said_text t ON t.rowid = s.id
          WHERE s.id IN (SELECT value FROM json_each(${JSON.stringify([...newest.values()])}))
          ORDER BY s.said_at DESC, s.id DESC LIMIT ${sessions}`
      }).pipe(Effect.orDie),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/SearchStore") {}

export const layer = Layer.effect(Service, make).pipe(
  Layer.provide(Layer.unwrap(Effect.map(PlatformNode.SearchSqlLayer, (layer) => layer))),
)

export const node = LayerNode.make({ service: Service, layer, deps: [PlatformNode.searchSqlLayer] })
