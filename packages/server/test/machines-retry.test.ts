import { assert, describe, it } from "@effect/vitest"
import { Machines } from "@vibest/server/machine/machines"
import { Duration, Effect, Schedule } from "effect"

describe("Machines.RETRY", () => {
  it.effect("backs off exponentially and starts over after a link that stayed up", () =>
    Effect.gen(function* () {
      const step = yield* Schedule.toStep(Machines.RETRY)
      const delays: Array<number> = []

      for (const steadyLinkLost of [false, false, false, true, false, false]) {
        const [, delay] = yield* step(0, steadyLinkLost)
        delays.push(Duration.toMillis(delay))
      }

      assert.deepStrictEqual(delays, [500, 1000, 2000, 500, 1000, 2000])
    }),
  )
})
