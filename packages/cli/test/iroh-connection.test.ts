import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { handshake } from "../src/vibestd/iroh.bun.ts"

it.effect("the end of a connection is waited for once, however many calls race it", () =>
  Effect.gen(function* () {
    let waits = 0
    const end = Promise.withResolvers<string>()

    const connection = yield* handshake(
      () =>
        Promise.resolve({
          alpn: () => new TextEncoder().encode("vibest/pipe/1"),
          remoteId: () => "key",
          close: () => undefined,
          closed: () => {
            waits++

            return end.promise
          },
        }),
      () => Promise.reject(new Error("no stream")),
    )

    for (const call of [1, 2, 3])
      assert.strictEqual(yield* Effect.raceFirst(Effect.succeed(call), connection.closed), call)
    end.resolve("closed by peer: revoked (code 403)")
    assert.isTrue((yield* connection.closed).refused)
    assert.strictEqual(waits, 1)
  }),
)
