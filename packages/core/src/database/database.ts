import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Option, Predicate, Schedule, String as Str } from "effect"
import { SqlClient, SqlError } from "effect/sql"

import { PlatformNode } from "../effect/platform.ts"
import { open, type ProjectMove } from "./migration.ts"

export * as Database from "./database.ts"

export const SQL_NAMES = { transformQueryNames: Str.camelToSnake, transformResultNames: Str.snakeToCamel } as const

export const PRIVATE_FILE = 0o600

const LOCK_RETRY = Schedule.spaced("10 millis").pipe(Schedule.upTo({ duration: "5 seconds" }))

const retryLockTimeout = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.retry(effect, {
    while: (error) => SqlError.isSqlError(error) && Predicate.isTagged(error.reason, "LockTimeoutError"),
    schedule: LOCK_RETRY,
  })

const moveProjectFolders = (moves: ReadonlyArray<ProjectMove>) =>
  Effect.gen(function* () {
    const layout = yield* Effect.serviceOption(Layout)
    const fs = yield* Effect.serviceOption(FileSystem.FileSystem)

    if (moves.length === 0 || Option.isNone(layout) || Option.isNone(fs)) return

    for (const { from, to } of moves) {
      const [oldDir, newDir] = [layout.value.project(from), layout.value.project(to)]

      yield* Effect.gen(function* () {
        if ((yield* fs.value.exists(oldDir)) && !(yield* fs.value.exists(newDir)))
          yield* fs.value.rename(oldDir, newDir)
      }).pipe(Effect.catch((error) => Effect.logWarning(`could not move project folder ${oldDir} to ${newDir}`, error)))
    }
  })

export interface Interface {
  readonly sql: SqlClient.SqlClient
}

export class Service extends Context.Service<Service, Interface>()("vibest/Database") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* moveProjectFolders(yield* open())
    yield* sql.unsafe("PRAGMA foreign_keys = ON")
    yield* retryLockTimeout(sql.unsafe("PRAGMA journal_mode = WAL"))
    yield* sql.unsafe("PRAGMA synchronous = NORMAL")
    yield* sql`UPDATE kv SET value = value WHERE key = ''`

    return Service.of({ sql })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.sqlClient, PlatformNode.layout, PlatformNode.fileSystem],
})
