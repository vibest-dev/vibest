import { assert, it } from "@effect/vitest"
import { Effect } from "effect"

import { handshake, isTailscale, portOf } from "../src/vibestd/iroh.bun.ts"

it("a computer listens on a port of its own that follows from its key", () => {
  assert.strictEqual(portOf("00000007".padEnd(64, "0")), 20_007)
  assert.strictEqual(portOf("ffffffff".padEnd(64, "0")), 27_295)
})

it("only an address of Tailscale goes into the link of a phone", () => {
  assert.deepStrictEqual(
    ["192.168.1.5:20007", "100.63.0.1:20007", "100.64.0.7:20007", "100.127.1.2:20007", "100.128.0.1:20007"].filter(
      isTailscale,
    ),
    ["100.64.0.7:20007", "100.127.1.2:20007"],
  )
})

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
