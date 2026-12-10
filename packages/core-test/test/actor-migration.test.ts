import { assert, describe, it } from "@effect/vitest"
import { actorMigration } from "@vibest/core/database/migration/20261209000003-actor"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

describe("20261209000003_actor", () => {
  it.effect("a stored process.ended and session.handoff name who acted actor, not by", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`CREATE TABLE event (position INTEGER PRIMARY KEY, type TEXT NOT NULL, data TEXT NOT NULL) STRICT`
      const user = JSON.stringify({ type: "user" })
      yield* sql`INSERT INTO event (position, type, data) VALUES
        (1, 'process.ended.1', ${`{"sessionId":"ses_a","processId":1,"reason":"stopped","by":${user}}`}),
        (2, 'process.ended.1', '{"sessionId":"ses_a","processId":2,"reason":"exited"}'),
        (3, 'session.handoff.1', ${`{"sessionId":"ses_a","harness":"pi","runtime":"herdr","by":${user}}`}),
        (4, 'session.renamed.1', '{"sessionId":"ses_a","name":"by"}')`
      yield* actorMigration.up(sql)

      const data = (yield* sql<{ data: string }>`SELECT data FROM event ORDER BY position`).map((row) =>
        JSON.parse(row.data),
      )

      assert.deepStrictEqual(data, [
        { sessionId: "ses_a", processId: 1, reason: "stopped", actor: { type: "user" } },
        { sessionId: "ses_a", processId: 2, reason: "exited" },
        { sessionId: "ses_a", harness: "pi", runtime: "herdr", actor: { type: "user" } },
        { sessionId: "ses_a", name: "by" },
      ])
    }).pipe(Effect.provide(memorySqlite)),
  )
})
