import { PIPE_MAGIC } from "@vibest/client/pipe-frame"
import { Context, Effect, Fiber, Layer } from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"

import { dialed, lineLayer } from "../src/line.ts"

const never = () => new Promise<never>(() => undefined)

it("dials anew after a line fell silent, though the phone never hears that it closed", () =>
  Effect.gen(function* () {
    const lines: { closed: boolean }[] = []

    const silent = dialed(async () => {
      const line = { closed: false }
      let greeted = false
      lines.push(line)

      return {
        read: () => {
          if (greeted) return never()
          greeted = true

          return Promise.resolve(PIPE_MAGIC)
        },
        write: async () => undefined,
        closed: never,
        close: () => {
          line.closed = true
        },
      }
    })

    const http = Context.get(yield* Layer.build(lineLayer(silent)), HttpClient.HttpClient)
    const lost = yield* Effect.forkChild(Effect.flip(http.get("http://vibest/api/session")))
    yield* TestClock.adjust("1 minute")
    expect((yield* Fiber.join(lost)).message).toContain("sent nothing for 45 s")

    yield* Effect.forkChild(Effect.flip(http.get("http://vibest/api/session")))
    yield* TestClock.adjust("1 second")
    expect(lines.map(({ closed }) => closed)).toEqual([true, false])
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise))
