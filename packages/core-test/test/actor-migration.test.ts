import { assert, describe, it } from "@effect/vitest"
import { equalToReplay } from "@vibest/core/bus"
import { open } from "@vibest/core/database/migration"
import { ACTOR_MIGRATION_ID } from "@vibest/core/database/schema.sql"
import { Projectors } from "@vibest/core/reactor"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const SESSION = "ses_fffffffffff0BBBBBBBBBBBBBB"
const user = { type: "user" }

const oldEvents = [
  [
    "session.created.1",
    {
      sessionId: SESSION,
      project: "prj_000000000001AAAAAAAAAAAAAA",
      agent: "general",
      name: "by",
      directory: "/p",
      harness: "pi",
      runtime: "herdr",
    },
  ],
  ["process.started.1", { sessionId: SESSION, processId: 1, harness: "pi", runtime: "herdr" }],
  ["process.ended.1", { sessionId: SESSION, processId: 1, reason: "stopped", by: user }],
  ["process.started.1", { sessionId: SESSION, processId: 2, harness: "pi", runtime: "herdr" }],
  ["process.ended.1", { sessionId: SESSION, processId: 2, reason: "exited" }],
  ["session.handoff.1", { sessionId: SESSION, harness: "claude", runtime: "herdr", by: user }],
  ["session.renamed.1", { sessionId: SESSION, name: "by" }],
] as const

describe("20261209000003_actor", () => {
  it.effect(
    "a stored process.ended and session.handoff name who acted actor, not by, and the read model equals a replay",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* open()

        for (const [index, [type, data]] of oldEvents.entries())
          yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data)
          VALUES (${`evt_${String(index).padStart(12, "0")}EEEEEEEEEEEEEE`}, ${SESSION}, ${index + 1}, 1000, ${type},
            ${JSON.stringify(data)})`
        yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${SESSION}, ${oldEvents.length})`
        yield* sql`DELETE FROM migration WHERE id = ${ACTOR_MIGRATION_ID}`
        yield* open()

        const data = (yield* sql<{ data: string }>`SELECT data FROM event ORDER BY position`).map((row) =>
          JSON.parse(row.data),
        )

        assert.deepStrictEqual(data, [
          oldEvents[0][1],
          oldEvents[1][1],
          { sessionId: SESSION, processId: 1, reason: "stopped", actor: user },
          oldEvents[3][1],
          oldEvents[4][1],
          { sessionId: SESSION, harness: "claude", runtime: "herdr", actor: user },
          oldEvents[6][1],
        ])
        assert.deepStrictEqual(yield* sql`SELECT id, end_reason FROM process ORDER BY id`, [
          { id: 1, endReason: "stopped" },
          { id: 2, endReason: "exited" },
        ])
        assert.isUndefined(yield* equalToReplay(sql).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(replaying())),
  )
})
