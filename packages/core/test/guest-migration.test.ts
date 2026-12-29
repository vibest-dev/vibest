import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import { installReleased } from "@vibest/core/fakes/released-schemas"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Environment } from "@vibest/schema/environment"
import { Effect } from "effect"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const P = Environment.Id.make("bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb")

describe("guest migration", () => {
  it.effect("keeps the ssh environments and starts with no guests", () =>
    Effect.gen(function* () {
      const sql = yield* installReleased("0.0.4-beta.2", L)
      yield* sql`INSERT INTO environment (environment_id, name, target, connected_at, created_at)
        VALUES (${P}, 'mb', 'root@mb', 2, 1)`
      yield* open(L)
      assert.deepStrictEqual(yield* sql`SELECT * FROM environment`, [
        {
          environmentId: P,
          name: "mb",
          publicKey: null,
          ssh: "root@mb",
          relay: null,
          admittedAt: null,
          callsMe: null,
        },
      ])
    }).pipe(Effect.provide(memorySqlite)),
  )
})
