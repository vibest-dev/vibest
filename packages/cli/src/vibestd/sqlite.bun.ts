import fs from "node:fs"
import fsPromises from "node:fs/promises"
import url from "node:url"

import { SqliteClient } from "@effect/sql-sqlite-bun"
import { PRIVATE_FILE, SQL_NAMES } from "@vibest/core/database/database"
import { knownMigrations } from "@vibest/core/database/migration"
import { DatabaseOpenFailed, inspectSchema, SchemaMismatch } from "@vibest/core/database/schema.sql"
import { SqliteFile } from "@vibest/plugin-builtins"
import { messageOf } from "@vibest/schema/error"
import { Effect, Layer, Predicate, Schedule } from "effect"
import { SqlError } from "effect/sql"

const sqliteLayer = (filename: string, readonly: boolean) =>
  SqliteClient.layer({ filename, readonly, disableWAL: true, ...SQL_NAMES })

const leavingNoFile = (filename: string) => `${url.pathToFileURL(filename).href}?immutable=1`

export const sqliteFiles = Layer.succeed(SqliteFile.Service, (file) =>
  Layer.suspend(() => {
    const inUse = fs.existsSync(`${file}-wal`)

    return SqliteClient.layer({ filename: inUse ? file : leavingNoFile(file), readonly: true, disableWAL: true })
  }),
)

const privateDatabase = (filename: string) =>
  Effect.tryPromise({
    try: async () => {
      if (process.platform === "win32") return

      if (!fs.existsSync(filename)) fs.closeSync(fs.openSync(filename, "a", PRIVATE_FILE))
      await fsPromises.chmod(filename, PRIVATE_FILE)

      for (const suffix of ["-wal", "-shm"]) {
        try {
          await fsPromises.chmod(filename + suffix, PRIVATE_FILE)
        } catch (error) {
          if (!Predicate.hasProperty(error, "code") || error.code !== "ENOENT") throw error
        }
      }
    },
    catch: (e) => new DatabaseOpenFailed({ file: filename, message: messageOf(e) }),
  })

export const searchSqlite = (filename: string) =>
  Layer.unwrap(Effect.as(privateDatabase(filename), sqliteLayer(filename, false)))

const INSPECT_RETRY = Schedule.spaced("10 millis").pipe(Schedule.upTo({ duration: "5 seconds" }))

const inspectFile = (filename: string, known: ReadonlySet<string> = knownMigrations()) =>
  inspectSchema(known).pipe(
    Effect.provide(sqliteLayer(filename, true)),
    Effect.scoped,
    Effect.retry({
      while: (error) =>
        SqlError.isSqlError(error) &&
        (Predicate.isTagged(error.reason, "LockTimeoutError") || Predicate.isTagged(error.reason, "ConnectionError")),
      schedule: INSPECT_RETRY,
    }),
    Effect.mapError((e) =>
      e instanceof SchemaMismatch
        ? new SchemaMismatch({
            version: e.version,
            applicationId: e.applicationId,
            ...(e.detail !== undefined && { detail: e.detail }),
            ...(e.older !== undefined && { older: e.older }),
            ...(e.unknownMigration !== undefined && { unknownMigration: e.unknownMigration }),
            ...(e.missingMigration !== undefined && { missingMigration: e.missingMigration }),
            file: filename,
          })
        : new DatabaseOpenFailed({ file: filename, message: e.message }),
    ),
  )

export const sqlite = (filename: string, known?: ReadonlySet<string>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      if (filename !== ":memory:") {
        const existed = yield* Effect.promise(() => Bun.file(filename).exists())

        if (existed) yield* inspectFile(filename, known)
        yield* privateDatabase(filename)
      }

      return sqliteLayer(filename, false)
    }),
  )
