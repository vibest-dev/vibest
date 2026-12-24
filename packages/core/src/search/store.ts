import type { Search } from "@vibest/schema/search"
import { Array as Arr, Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

export * as SearchStore from "./store.ts"

const LAYOUT = 2

const TABLES = [
  "DROP TABLE IF EXISTS said",
  "DROP TABLE IF EXISTS record",
  `CREATE TABLE said (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, message_id TEXT NOT NULL,
    said_by TEXT NOT NULL, said_at INTEGER NOT NULL, text TEXT NOT NULL)`,
  "CREATE TABLE record (session_id TEXT PRIMARY KEY, stamp TEXT NOT NULL, turn TEXT NOT NULL, turn_at INTEGER NOT NULL)",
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

export interface Read {
  readonly stamp: string
  readonly turn: string
  readonly turnAt: number
}

const containing = (query: string) => `%${query.replace(/[\\%_]/g, "\\$&")}%`

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql.unsafe("PRAGMA page_size = 32768")
  yield* sql.unsafe("PRAGMA journal_mode = WAL")
  yield* sql.unsafe("PRAGMA synchronous = NORMAL")
  yield* sql.unsafe("PRAGMA secure_delete = ON")

  const [stored] = yield* sql.unsafe<{ userVersion: number }>("PRAGMA user_version")

  if (stored?.userVersion !== LAYOUT)
    yield* sql.withTransaction(Effect.forEach(TABLES, (statement) => sql.unsafe(statement), { discard: true }))

  const dropped = sql.unsafe("PRAGMA wal_checkpoint(TRUNCATE)")

  const readOf = Effect.fn("SearchStore.readOf")((sessionId: string) =>
    sql<Read>`SELECT stamp, turn, turn_at FROM record WHERE session_id = ${sessionId}`.pipe(
      Effect.map((rows) => rows[0]),
      Effect.orDie,
    ),
  )

  const batch = (query: string, among: string | undefined, before: { readonly saidAt: number; readonly id: number }) =>
    sql<{ id: number; sessionId: string; saidAt: number }>`SELECT id, session_id, said_at FROM said
      WHERE (said_at, id) < (${before.saidAt}, ${before.id})
        ${among === undefined ? sql`` : sql`AND session_id IN (SELECT value FROM json_each(${among}))`}
        AND text LIKE ${containing(query)} ESCAPE '\\'
      ORDER BY said_at DESC, id DESC LIMIT ${BATCH}`

  return {
    readSessions: sql<{ sessionId: string }>`SELECT session_id FROM record`.pipe(
      Effect.map((rows) => rows.map((row) => row.sessionId)),
      Effect.orDie,
    ),

    readOf,

    keep: Effect.fn("SearchStore.keep")((sessions: ReadonlyArray<string>) => {
      const kept = JSON.stringify(sessions)

      return sql`DELETE FROM said WHERE session_id NOT IN (SELECT value FROM json_each(${kept}))`.pipe(
        Effect.andThen(sql`DELETE FROM record WHERE session_id NOT IN (SELECT value FROM json_each(${kept}))`),
        sql.withTransaction,
        Effect.andThen(dropped),
        Effect.asVoid,
        Effect.orDie,
      )
    }),

    forget: Effect.fn("SearchStore.forget")(function* (sessionId: string) {
      if ((yield* readOf(sessionId)) === undefined) return

      yield* sql`DELETE FROM said WHERE session_id = ${sessionId}`.pipe(
        Effect.andThen(sql`DELETE FROM record WHERE session_id = ${sessionId}`),
        sql.withTransaction,
        Effect.andThen(dropped),
        Effect.orDie,
      )
    }),

    write: Effect.fn("SearchStore.write")(function* (
      sessionId: string,
      from: string | undefined,
      said: ReadonlyArray<Said>,
      { stamp, turn, turnAt }: Read,
    ) {
      const before = yield* readOf(sessionId)

      const replaced =
        from === undefined
          ? sql`session_id = ${sessionId}`
          : sql`session_id = ${sessionId}
              AND id >= (SELECT min(id) FROM said WHERE session_id = ${sessionId} AND message_id = ${from})`

      yield* sql`DELETE FROM said WHERE ${replaced}`.pipe(
        Effect.andThen(
          Effect.forEach(
            Arr.chunksOf(said, BATCH),
            (some) => sql`INSERT INTO said (session_id, message_id, said_by, said_at, text)
              SELECT ${sessionId}, value ->> 'messageId', value ->> 'saidBy', value ->> 'saidAt', value ->> 'text'
              FROM json_each(${JSON.stringify(some)}) ORDER BY key`,
            { discard: true },
          ),
        ),
        Effect.andThen(sql`INSERT INTO record (session_id, stamp, turn, turn_at)
          VALUES (${sessionId}, ${stamp}, ${turn}, ${turnAt})
          ON CONFLICT (session_id) DO UPDATE SET stamp = excluded.stamp, turn = excluded.turn, turn_at = excluded.turn_at`),
        sql.withTransaction,
        Effect.andThen(before === undefined ? Effect.void : dropped),
        Effect.orDie,
      )
    }),

    newest: Effect.fn("SearchStore.newest")((query: string, sessions: number, among?: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const newest = new Map<string, number>()
        const allowed = among && JSON.stringify(among)

        for (let before = { saidAt: Number.MAX_SAFE_INTEGER, id: 0 }; newest.size < sessions;) {
          const rows = yield* batch(query, allowed, before)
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
