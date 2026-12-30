import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import { installReleased } from "@vibest/core/fakes/released-schemas"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Environment } from "@vibest/schema/environment"
import { Effect } from "effect"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const MINI = Environment.Id.make("bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb")
const SERVER = Environment.Id.make("cccccccc-cccc-4ccc-accc-cccccccccccc")
const GUEST = Environment.Id.make("dddddddd-dddd-4ddd-8ddd-dddddddddddd")
const GREETED = Environment.Id.make("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")

describe("one row for each environment", () => {
  it.effect("joins what the three tables said of one computer, under the name given here", () =>
    Effect.gen(function* () {
      const sql = yield* installReleased("0.0.7", L)
      yield* sql`INSERT INTO environment (environment_id, name, target, connected_at, created_at, public_key) VALUES
        (${MINI}, 'mini', 'https://relay.example/', 9, 1, 'key-mini'), (${SERVER}, 'server', 'me@server', 9, 2, NULL)`
      yield* sql`INSERT INTO guest (environment_id, public_key, name, created_at) VALUES
        (${MINI}, 'key-mini', 'Mac-mini-3', 3), (${SERVER}, 'key-server', 'srv-01', 4), (${GUEST}, 'key-guest', 'm1', 5)`
      yield* sql`INSERT INTO remote (id, name, connected_at, calls_me) VALUES
        (${MINI}, 'Mac-mini-3', 9, 'macbook'), (${GREETED}, 'old', 9, '')`
      yield* open(L)
      const empty = { publicKey: null, ssh: null, relay: null, admittedAt: null, callsMe: null }
      assert.deepStrictEqual(yield* sql`SELECT * FROM environment ORDER BY environment_id`, [
        {
          environmentId: MINI,
          name: "mini",
          publicKey: "key-mini",
          ssh: null,
          relay: "https://relay.example/",
          admittedAt: 3,
          callsMe: "macbook",
        },
        { ...empty, environmentId: SERVER, name: "server", publicKey: "key-server", ssh: "me@server", admittedAt: 4 },
        { ...empty, environmentId: GUEST, name: "m1", publicKey: "key-guest", admittedAt: 5 },
        { ...empty, environmentId: GREETED, name: "old", callsMe: "" },
      ])
    }).pipe(Effect.provide(memorySqlite)),
  )
})
