import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Predicate, Schedule, String as Str } from "effect"
import { SqlClient, SqlError } from "effect/sql"

import { PlatformNode } from "../effect/platform.ts"
import { Identity } from "../identity.ts"
import { open } from "./migration.ts"

export * as Database from "./database.ts"

const NAME_CACHE_MAX = 1024

const memoizeName = (transform: (name: string) => string) => {
  const cache = new Map<string, string>()

  return (name: string): string => {
    const cached = cache.get(name)

    if (cached !== undefined) return cached
    const converted = transform(name)

    if (cache.size < NAME_CACHE_MAX) cache.set(name, converted)

    return converted
  }
}

export const SQL_NAMES = {
  transformQueryNames: memoizeName(Str.camelToSnake),
  transformResultNames: memoizeName(Str.snakeToCamel),
} as const

export const PRIVATE_FILE = 0o600

const LOCK_RETRY = Schedule.spaced("10 millis").pipe(Schedule.upTo({ duration: "5 seconds" }))

const retryLockTimeout = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.retry(effect, {
    while: (error) => SqlError.isSqlError(error) && Predicate.isTagged(error.reason, "LockTimeoutError"),
    schedule: LOCK_RETRY,
  })

export interface Interface {
  readonly sql: SqlClient.SqlClient
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Database") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const identity = yield* Identity.Service
    const sql = yield* SqlClient.SqlClient
    yield* open(identity.id)
    yield* sql.unsafe("PRAGMA foreign_keys = ON")
    yield* retryLockTimeout(sql.unsafe("PRAGMA journal_mode = WAL"))
    yield* sql.unsafe("PRAGMA synchronous = NORMAL")
    yield* sql`UPDATE kv SET value = value WHERE key = ''`

    if (identity.saveFingerprint) yield* identity.saveFingerprint

    return Service.of({ sql })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Identity.node, PlatformNode.sqlClient, PlatformNode.secureRandom],
})
