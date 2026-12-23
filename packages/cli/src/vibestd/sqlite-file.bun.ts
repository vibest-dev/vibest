import fs from "node:fs"
import fsPromises from "node:fs/promises"
import url from "node:url"

import { SqliteClient } from "@effect/sql-sqlite-bun"
import { PRIVATE_FILE, SQL_NAMES } from "@vibest/core/database/database"
import { DatabaseOpenFailed } from "@vibest/core/database/schema.sql"
import { SqliteFile } from "@vibest/plugin-builtins/transcripts"
import { messageOf } from "@vibest/schema/error"
import { Effect, Layer, Predicate } from "effect"

export const sqliteLayer = (filename: string, readonly: boolean) =>
  SqliteClient.layer({ filename, readonly, disableWAL: true, ...SQL_NAMES })

const leavingNoFile = (filename: string) => `${url.pathToFileURL(filename).href}?immutable=1`

export const sqliteFiles = Layer.succeed(SqliteFile.Service, (file) =>
  Layer.suspend(() => {
    const inUse = fs.existsSync(`${file}-wal`)

    return SqliteClient.layer({ filename: inUse ? file : leavingNoFile(file), readonly: true, disableWAL: true })
  }),
)

export const privateDatabase = (filename: string) =>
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
