import type { Search } from "@vibest/schema/search"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

export * as SearchStore from "./store.ts"

const LAYOUT = 1

const TABLES = [
  "DROP TABLE IF EXISTS said",
  "DROP TABLE IF EXISTS record",
  `CREATE TABLE said (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, message_id TEXT NOT NULL,
    said_by TEXT NOT NULL, said_at INTEGER NOT NULL, text TEXT NOT NULL)`,
  "CREATE TABLE record (session_id TEXT PRIMARY KEY, stamp TEXT NOT NULL)",
  "CREATE INDEX said_session ON said (session_id)",
  "CREATE INDEX said_time ON said (said_at)",
  `PRAGMA user_version = ${LAYOUT}`,
]

const BATCH = 200

export interface Said {
  readonly messageId: string
  readonly saidBy: Search.Speaker
  readonly saidAt: number
  readonly text: string
}

export interface Found extends Said {
  readonly sessionId: string
}

export interface Place {
  readonly id: number
  readonly messageId: string
}

const containing = (query: string) => `%${query.replace(/[\\%_]/g, "\\$&")}%`

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql.unsafe("PRAGMA page_size = 32768")
  yield* sql.unsafe("PRAGMA journal_mode = WAL")
  yield* sql.unsafe("PRAGMA synchronous = NORMAL")

  const [stored] = yield* sql.unsafe<{ userVersion: number }>("PRAGMA user_version")

  if (stored?.userVersion !== LAYOUT)
    yield* sql.withTransaction(Effect.forEach(TABLES, (statement) => sql.unsafe(statement), { discard: true }))

  const batch = (query: string, before: { readonly saidAt: number; readonly id: number }) =>
    sql<{ id: number; sessionId: string; saidAt: number }>`SELECT id, session_id, said_at FROM said
      WHERE (said_at, id) < (${before.saidAt}, ${before.id}) AND text LIKE ${containing(query)} ESCAPE '\\'
      ORDER BY said_at DESC, id DESC LIMIT ${BATCH}`

  return {
    stamped: sql<{ sessionId: string }>`SELECT session_id FROM record`.pipe(
      Effect.map((rows) => rows.map((row) => row.sessionId)),
      Effect.orDie,
    ),

    keep: Effect.fn("SearchStore.keep")((sessions: ReadonlyArray<string>) => {
      const kept = JSON.stringify(sessions)

      return sql`DELETE FROM said WHERE session_id NOT IN (SELECT value FROM json_each(${kept}))`.pipe(
        Effect.andThen(sql`DELETE FROM record WHERE session_id NOT IN (SELECT value FROM json_each(${kept}))`),
        sql.withTransaction,
        Effect.asVoid,
        Effect.orDie,
      )
    }),

    forget: Effect.fn("SearchStore.forget")((sessionId: string) =>
      sql`DELETE FROM said WHERE session_id = ${sessionId}`.pipe(
        Effect.andThen(sql`DELETE FROM record WHERE session_id = ${sessionId}`),
        sql.withTransaction,
        Effect.asVoid,
        Effect.orDie,
      ),
    ),

    stampOf: Effect.fn("SearchStore.stampOf")((sessionId: string) =>
      sql<{ stamp: string }>`SELECT stamp FROM record WHERE session_id = ${sessionId}`.pipe(
        Effect.map((rows) => rows[0]?.stamp),
        Effect.orDie,
      ),
    ),

    stamp: Effect.fn("SearchStore.stamp")((sessionId: string, stamp: string) =>
      sql`INSERT INTO record (session_id, stamp) VALUES (${sessionId}, ${stamp})
        ON CONFLICT (session_id) DO UPDATE SET stamp = excluded.stamp`.pipe(Effect.asVoid, Effect.orDie),
    ),

    last: Effect.fn("SearchStore.last")((sessionId: string) =>
      sql<Place>`SELECT min(id) AS id, message_id FROM said WHERE session_id = ${sessionId}
        GROUP BY message_id ORDER BY id DESC LIMIT 1`.pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      ),
    ),

    drop: Effect.fn("SearchStore.drop")((sessionId: string, from: number) =>
      sql`DELETE FROM said WHERE session_id = ${sessionId} AND id >= ${from}`.pipe(Effect.asVoid, Effect.orDie),
    ),

    add: Effect.fn("SearchStore.add")((sessionId: string, said: ReadonlyArray<Said>) =>
      Effect.forEach(
        said,
        ({ messageId, saidBy, saidAt, text }) => sql`INSERT INTO said (session_id, message_id, said_by, said_at, text)
          VALUES (${sessionId}, ${messageId}, ${saidBy}, ${saidAt}, ${text})`,
        { discard: true },
      ).pipe(sql.withTransaction, Effect.orDie),
    ),

    newest: Effect.fn("SearchStore.newest")((query: string, sessions: number) =>
      Effect.gen(function* () {
        const newest = new Map<string, number>()

        for (let before = { saidAt: Number.MAX_SAFE_INTEGER, id: 0 }; newest.size < sessions;) {
          const rows = yield* batch(query, before)
          const last = rows.at(-1)

          for (const row of rows) if (!newest.has(row.sessionId)) newest.set(row.sessionId, row.id)

          if (last === undefined || rows.length < BATCH) break
          before = last
        }

        return yield* sql<Found>`SELECT session_id, message_id, said_by, said_at, text FROM said
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify([...newest.values()])}))
          ORDER BY said_at DESC, id DESC LIMIT ${sessions}`
      }).pipe(Effect.orDie),
    ),
  }
}).pipe(Effect.orDie)

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/SearchStore") {}

export const layer = Layer.effect(Service, make)
