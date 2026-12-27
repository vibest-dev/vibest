import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import { installReleased } from "@vibest/core/fakes/released-schemas"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Environment } from "@vibest/schema/environment"
import { Effect } from "effect"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const P = Environment.Id.make("bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb")

describe("phone migration", () => {
  it.effect("keeps the environments that may connect here", () =>
    Effect.gen(function* () {
      const sql = yield* installReleased("0.0.5", L)
      yield* sql`INSERT INTO guest (environment_id, public_key, name, created_at) VALUES (${P}, 'key', 'laptop', 1)`
      yield* open(L)
      assert.deepStrictEqual(yield* sql`SELECT * FROM guest`, [
        {
          id: P,
          kind: "environment",
          environmentId: P,
          publicKey: "key",
          name: "laptop",
          createdAt: 1,
          usedAt: null,
        },
      ])
    }).pipe(Effect.provide(memorySqlite)),
  )
})
