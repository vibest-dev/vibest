import fs from "node:fs/promises"

import { SqliteClient } from "@effect/sql-sqlite-bun"
import { assert, describe, it } from "@effect/vitest"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { sqlite } from "@vibest/cli/vibestd/sqlite.bun"
import { SQL_NAMES } from "@vibest/core/database/database"
import { databaseWithSql } from "@vibest/core/fakes/db"
import { projectOf, tempDirectory } from "@vibest/core/fakes/directory"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { SqliteFile } from "@vibest/plugin-builtins/transcripts"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"

const modeOf = (path: string) => Effect.promise(async () => (await fs.stat(path)).mode & 0o777)

const modes = (file: string) =>
  Effect.gen(function* () {
    return { db: yield* modeOf(file), wal: yield* modeOf(`${file}-wal`), shm: yield* modeOf(`${file}-shm`) }
  })

describe("SQLite", () => {
  it.effect(
    "the connection vibest opens enforces foreign keys: an event for an aggregate with no sequence row is refused",
    () =>
      Effect.gen(function* () {
        const file = `${yield* tempDirectory("vibest-sqlite-fk-")}/vibest.db`

        const refused = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient

          return yield* Effect.flip(
            sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
            VALUES ('evt_orphan', 'no-such-aggregate', 1, 0, 'test', '{}')`,
          )
        }).pipe(Effect.provide(databaseWithSql(sqlite(file))))

        assert.include(String((refused.reason as { readonly cause?: unknown }).cause), "FOREIGN KEY constraint failed")
      }).pipe(Effect.provide(services)),
  )

  it.effect(
    "vibest.db and its wal and shm are mode 0600, including files that were looser (a second connection holds the wal open so SQLite neither deletes nor recreates it)",
    () =>
      Effect.gen(function* () {
        const file = `${yield* tempDirectory("vibest-sqlite-mode-")}/vibest.db`
        const modesWhileOpen = modes(file).pipe(Effect.provide(databaseWithSql(sqlite(file))))
        assert.deepStrictEqual(yield* modesWhileOpen, { db: 0o600, wal: 0o600, shm: 0o600 })
        yield* Effect.gen(function* () {
          const walHolder = Context.get(
            yield* Layer.build(SqliteClient.layer({ filename: file, ...SQL_NAMES })),
            SqlClient.SqlClient,
          )

          yield* walHolder`SELECT count(*) AS n FROM sqlite_master`
          yield* Effect.promise(() =>
            Promise.all([file, `${file}-wal`, `${file}-shm`].map((path) => fs.chmod(path, 0o644))),
          )
          assert.deepStrictEqual(yield* modesWhileOpen, { db: 0o600, wal: 0o600, shm: 0o600 })
        }).pipe(Effect.scoped)
      }).pipe(Effect.provide(services)),
  )

  it.effect("a writable transaction is BEGIN IMMEDIATE", () =>
    Effect.gen(function* () {
      const dir = yield* tempDirectory("vibest-sqlite-lock-")
      const file = `${dir}/lock.db`
      const vibestsOwnConnection = Context.get(yield* Layer.build(sqlite(file)), SqlClient.SqlClient)

      const writerThatTimesOutFast = Context.get(
        yield* Layer.build(SqliteClient.layer({ filename: file, busyTimeout: "50 millis", ...SQL_NAMES })),
        SqlClient.SqlClient,
      )

      const gate = yield* Deferred.make<void>()
      const started = yield* Deferred.make<void>()

      const holder = yield* vibestsOwnConnection
        .withTransaction(
          Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(gate)
          }),
        )
        .pipe(Effect.forkChild)

      yield* Deferred.await(started)
      assert.strictEqual((yield* writerThatTimesOutFast<{ n: number }>`SELECT 1 AS n`)[0]?.n, 1)

      const exit = yield* writerThatTimesOutFast
        .withTransaction(writerThatTimesOutFast`SELECT 1 AS n`)
        .pipe(Effect.exit)

      yield* Deferred.succeed(gate, undefined)
      yield* Fiber.join(holder)
      assert.isTrue(Exit.isFailure(exit))

      if (Exit.isFailure(exit))
        assert.strictEqual(Option.getOrUndefined(Cause.findErrorOption(exit.cause))?.reason._tag, "LockTimeoutError")
    }).pipe(Effect.provide(services)),
  )

  it.live("interrupting a fiber queued for a transaction does not leak the write permit", () =>
    Effect.gen(function* () {
      const file = `${yield* tempDirectory("vibest-sqlite-interrupt-")}/vibest.db`
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const starters = [["withTransaction", () => sql.withTransaction(Effect.never)]] as const

        for (const [label, start] of starters) {
          for (let offset = 0; offset <= 30; offset++) {
            const gate = yield* Deferred.make<void>()
            const holding = yield* Deferred.make<void>()

            const holder = yield* sql
              .withTransaction(
                Effect.gen(function* () {
                  yield* Deferred.succeed(holding, undefined)
                  yield* Deferred.await(gate)
                }),
              )
              .pipe(Effect.forkChild)

            yield* Deferred.await(holding)
            const waiter = yield* start().pipe(Effect.forkChild)

            for (let step = 0; step < offset; step++) yield* Effect.yieldNow
            yield* Effect.all(
              [Fiber.interrupt(waiter), Deferred.succeed(gate, undefined).pipe(Effect.andThen(Fiber.join(holder)))],
              { concurrency: "unbounded" },
            )
            yield* sql`SELECT 1`.pipe(
              Effect.timeout("1 second"),
              Effect.catchTag("TimeoutError", () =>
                Effect.die(`write permit leaked at ${label} yield offset ${offset}`),
              ),
            )
          }
        }
      }).pipe(Effect.provide(databaseWithSql(sqlite(file))))
    }).pipe(Effect.provide(services)),
  )

  it.effect("two creates of one never-seen directory are the same project", () =>
    Effect.gen(function* () {
      const file = `${yield* tempDirectory("vibest-sqlite-project-")}/vibest.db`
      const open = databaseWithSql(sqlite(file))
      const createFileFirst = Effect.void.pipe(Effect.provide(open))
      yield* createFileFirst
      const dir = `${file}-repo`

      const create = Effect.gen(function* () {
        return yield* (yield* ProjectStore.Service).createProject(dir, [
          { path: `${dir}/app`, url: "git@example.com:a.git" },
        ])
      }).pipe(Effect.provide(open))

      const [a, b] = yield* Effect.all([create, create], { concurrency: 2 })
      assert.strictEqual(a, b)
      assert.strictEqual(yield* create, a)

      const rows = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient

        return yield* sql<{ id: string; path: string }>`SELECT p.id, r.path FROM project p
          LEFT JOIN project_repository r ON r.project_id = p.id WHERE p.directory = ${dir}`
      }).pipe(Effect.provide(open))

      assert.deepStrictEqual(rows, [{ id: a, path: `${dir}/app` }])
    }).pipe(Effect.provide(services)),
  )
})

describe("a vibestd restart", () => {
  it.effect("a hand-over cut off by a restart stays unconfirmed, not failed", () =>
    Effect.gen(function* () {
      const file = `${yield* tempDirectory("vibest-sqlite-recover-")}/vibest.db`

      const id = yield* Effect.gen(function* () {
        const db = { session: yield* SessionStore.Service, inbox: yield* InboxStore.Service }
        const place = { runtime: "fake", target: { id: "a" } }

        const { sessionId } = yield* db.session.startRoot(yield* projectOf("a"), "claude", place, {
          agent: "coordinator",
        })

        yield* db.inbox.sendOnce(sessionId, "a", { type: "vibest" })

        const [row] = yield* (yield* SqlClient.SqlClient)<{
          id: number
        }>`SELECT id FROM inbox WHERE recipient_session_id = ${sessionId}`

        assert.deepStrictEqual(yield* db.inbox.claim(sessionId, [row!.id]), [row!.id])

        return row!.id
      }).pipe(Effect.provide(databaseWithSql(sqlite(file))))

      const statuses = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient

        return yield* sql<{ id: number; status: string }>`SELECT id, status FROM inbox WHERE id = ${id}`
      }).pipe(Effect.provide(databaseWithSql(sqlite(file))))

      assert.deepStrictEqual(
        statuses.map((r) => r.status),
        ["delivering"],
      )
    }).pipe(Effect.provide(services)),
  )

  it.effect(
    "a harness's own database is read while its program writes to it, and no file is left beside it after",
    () =>
      Effect.gen(function* () {
        const directory = yield* tempDirectory("vibest-sqlite-harness-")
        const file = `${directory}/session.sqlite`
        const open = yield* SqliteFile.Service

        const read = Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient

          return (yield* sql<{ readonly text: string }>`SELECT text FROM said`).map((row) => row.text)
        })

        yield* Effect.gen(function* () {
          const program = yield* SqlClient.SqlClient
          yield* program`CREATE TABLE said (text TEXT)`
          yield* program`INSERT INTO said VALUES ('hello')`
          assert.deepStrictEqual(yield* Effect.provide(read, open(file)), ["hello"])
        }).pipe(Effect.provide(SqliteClient.layer({ filename: file })))

        assert.deepStrictEqual(yield* Effect.provide(read, open(file)), ["hello"])
        assert.deepStrictEqual(yield* Effect.promise(() => fs.readdir(directory)), ["session.sqlite"])
      }).pipe(Effect.provide(services)),
  )
})
