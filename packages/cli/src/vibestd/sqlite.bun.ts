import { knownMigrations } from "@vibest/core/database/migration"
import { DatabaseOpenFailed, inspectSchema, SchemaMismatch } from "@vibest/core/database/schema.sql"
import { Effect, Layer, Predicate, Schedule } from "effect"
import { SqlError } from "effect/sql"

import { privateDatabase, sqliteLayer } from "./sqlite-file.bun.ts"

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
