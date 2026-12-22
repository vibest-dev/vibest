import { assert, describe, it } from "@effect/vitest"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { knownMigrations, open } from "@vibest/core/database/migration"
import { inspectSchema } from "@vibest/core/database/schema.sql"
import { testIdentity } from "@vibest/core/fakes/db"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Projectors } from "@vibest/core/reactor"
import { ProjectEvent } from "@vibest/schema/project-event"
import { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const P = "prj_1111111111110000000000000P"
const MAIN = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
const SUB = "ses_bbbbbbbbbbbb0000000000000B"

const memory = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const rowsOf = (sql: SqlClient.SqlClient, query: string) => sql.unsafe<Record<string, string | number | null>>(query)

const seed = Effect.gen(function* () {
  yield* open(testIdentity.id)
  const bus = yield* Bus.Service
  const sql = yield* SqlClient.SqlClient
  yield* bus.transaction(
    Effect.gen(function* () {
      yield* bus.publish(ProjectEvent.Created, { projectId: P, directory: "/w/app", repositories: [] }, { at: 100 })
      yield* bus.publish(
        SessionEvent.Created,
        {
          sessionId: MAIN,
          projectId: P,
          agent: "main",
          title: "main",
          directory: "/w/app",
          harness: "claude",
          runtime: "herdr",
        },
        { at: 110 },
      )
      yield* bus.publish(
        SessionEvent.Created,
        {
          sessionId: SUB,
          projectId: P,
          agent: "general",
          title: "sub",
          directory: "/w/app",
          harness: "claude",
          runtime: "herdr",
          parentSessionId: MAIN,
        },
        { at: 120 },
      )
      yield* bus.publish(
        SessionEvent.InboxEnqueued,
        {
          sessionId: SUB,
          messageId: 1,
          sourceEnvironmentId: testIdentity.id,
          sender: { type: "session", environmentId: testIdentity.id, sessionId: MAIN },
          delivery: "queue",
          text: "hi",
        },
        { at: 130 },
      )
    }),
  )

  return { bus, sql }
})

describe("rebuild and open", () => {
  it.effect("open on an already-migrated database is O(1) and preserves operational tables without replay", () =>
    Effect.gen(function* () {
      const { sql } = yield* seed
      yield* sql`UPDATE session SET title = 'kept-without-replay' WHERE id = ${SUB}`
      yield* open(testIdentity.id)
      assert.deepStrictEqual(yield* rowsOf(sql, `SELECT title FROM session WHERE id = '${SUB}'`), [
        { title: "kept-without-replay" },
      ])
    }).pipe(Effect.provide(memory())),
  )

  it.effect(
    "rebuild drops stray tables, preserves log indexes so inspectSchema stays ready, and replays identically",
    () =>
      Effect.gen(function* () {
        const { bus, sql } = yield* seed
        yield* sql`CREATE TABLE answer (execution INTEGER PRIMARY KEY)`
        yield* sql`DELETE FROM inbox`
        yield* bus.rebuild
        assert.deepStrictEqual(yield* rowsOf(sql, "SELECT name FROM sqlite_schema WHERE name = 'answer'"), [])
        assert.strictEqual(yield* inspectSchema(knownMigrations()), "ready")
        assert.strictEqual(yield* equalToReplay(sql).pipe(Effect.provide(memory())), undefined)
        const [inbox] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM inbox`
        assert.strictEqual(inbox!.n, 1)
      }).pipe(Effect.provide(memory())),
  )

  it.effect("a log row of a type outside the manifest fails the rebuild, names it and changes nothing", () =>
    Effect.gen(function* () {
      const { bus, sql } = yield* seed
      yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
        VALUES ('evt_test_unknown', ${SUB}, 99, 1, 'session.purged.1', '{}')`
      const error = yield* bus.rebuild.pipe(Effect.flip)
      assert.strictEqual(error._tag, "InvalidDurableEvent")
      assert.include(error.message, `event ${SUB} 99`)
      const [sessions] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM session`
      assert.strictEqual(sessions!.n, 2)
    }).pipe(Effect.provide(memory())),
  )
})
