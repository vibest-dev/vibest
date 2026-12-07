import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Option, Predicate, Schedule, Schema, String as Str } from "effect"
import { SqlClient, SqlError } from "effect/sql"

import { PlatformNode } from "../effect/platform.ts"
import { open } from "./migration.ts"
import { SUFFIX_LENGTH, suffixFor } from "./migration/rewrite.ts"

export * as Database from "./database.ts"

export const SQL_NAMES = { transformQueryNames: Str.camelToSnake, transformResultNames: Str.snakeToCamel } as const

export const PRIVATE_FILE = 0o600

const LOCK_RETRY = Schedule.spaced("10 millis").pipe(Schedule.upTo({ duration: "5 seconds" }))

const retryLockTimeout = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.retry(effect, {
    while: (error) => SqlError.isSqlError(error) && Predicate.isTagged(error.reason, "LockTimeoutError"),
    schedule: LOCK_RETRY,
  })

export class MemoryFolderConflict extends Schema.TaggedError<MemoryFolderConflict>()("MemoryFolderConflict", {
  directory: Schema.String,
}) {
  override get message() {
    return `${this.directory} has both memories/ and memory/. Not renaming. Move one aside by hand, then start vibestd again.`
  }
}

const isDirectory = (fs: FileSystem.FileSystem, target: string) =>
  fs.stat(target).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.orElseSucceed(() => false),
  )

const pathExists = (fs: FileSystem.FileSystem, target: string) =>
  fs.stat(target).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

export const migrateMemoryFolder = Effect.fn("Database.migrateMemoryFolder")(function* (
  fs: FileSystem.FileSystem,
  projectDir: string,
) {
  const legacy = `${projectDir}/memories`
  const current = `${projectDir}/memory`

  if (!(yield* isDirectory(fs, legacy))) return

  if (yield* pathExists(fs, current)) return yield* new MemoryFolderConflict({ directory: projectDir })

  yield* fs.rename(legacy, current).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        const legacyLeft = yield* isDirectory(fs, legacy)
        const currentThere = yield* pathExists(fs, current)

        if (!legacyLeft && currentThere) return

        if (legacyLeft && currentThere) return yield* new MemoryFolderConflict({ directory: projectDir })

        return yield* Effect.fail(error)
      }),
    ),
  )
})

const migrateMemoryFolders = Effect.gen(function* () {
  const layout = yield* Effect.serviceOption(Layout)
  const fs = yield* Effect.serviceOption(FileSystem.FileSystem)

  if (Option.isNone(layout) || Option.isNone(fs)) return

  if (!(yield* fs.value.exists(layout.value.projects))) return

  for (const name of yield* fs.value.readDirectory(layout.value.projects)) {
    yield* migrateMemoryFolder(fs.value, layout.value.project(name))
  }
})

const LEGACY_PROJECT_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{40})$/

const projectsBySuffix = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const ids = yield* sql<{ id: string }>`SELECT id FROM project WHERE substr(id, 1, 4) = 'prj_'`

    const groups = Map.groupBy(
      ids.map((row) => row.id),
      (id) => id.slice(-SUFFIX_LENGTH),
    )

    return new Map([...groups].flatMap(([suffix, [id, ...rest]]) => (rest.length === 0 ? [[suffix, id!]] : [])))
  })

const reconcileProjectFolders = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const layout = yield* Effect.serviceOption(Layout)
    const fs = yield* Effect.serviceOption(FileSystem.FileSystem)

    if (Option.isNone(layout) || Option.isNone(fs) || !(yield* fs.value.exists(layout.value.projects))) return
    const bySuffix = yield* projectsBySuffix(sql)

    for (const name of yield* fs.value.readDirectory(layout.value.projects)) {
      const newId = LEGACY_PROJECT_ID.test(name) ? bySuffix.get(suffixFor(name)) : undefined

      if (newId === undefined) continue
      const [oldDir, newDir] = [layout.value.project(name), layout.value.project(newId)]

      yield* Effect.gen(function* () {
        if (Option.isSome(yield* Effect.option(fs.value.readLink(oldDir)))) return

        if (!(yield* fs.value.exists(newDir))) yield* fs.value.rename(oldDir, newDir)

        if ((yield* fs.value.exists(newDir)) && !(yield* fs.value.exists(oldDir)))
          yield* fs.value.symlink(newId, oldDir)
      }).pipe(Effect.catch((error) => Effect.logWarning(`could not move project folder ${oldDir} to ${newDir}`, error)))
    }
  }).pipe(Effect.catch((error) => Effect.logWarning("could not reconcile project folders", error)))

export interface Interface {
  readonly sql: SqlClient.SqlClient
}

export class Service extends Context.Service<Service, Interface>()("vibest/Database") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* open()
    yield* reconcileProjectFolders(sql)
    yield* migrateMemoryFolders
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
