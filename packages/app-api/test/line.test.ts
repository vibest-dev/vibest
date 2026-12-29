import { PIPE_MAGIC } from "@vibest/client/pipe-frame"
import { Context, Effect, Layer } from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"

import { dialed, lineLayer } from "../src/line.ts"

const never = () => new Promise<never>(() => undefined)

const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)))

it("dials anew after a line fell silent, though the phone never hears that it closed", () =>
  Effect.gen(function* () {
    const lines: { closed: boolean }[] = []
    const greeted = Promise.withResolvers<void>()

    const silent = dialed(async () => {
      const line = { closed: false }
      let reads = 0
      lines.push(line)

      return {
        read: () => {
          reads += 1

          if (reads === 1) return Promise.resolve(PIPE_MAGIC)
          greeted.resolve()

          return never()
        },
        write: async () => undefined,
        closed: never,
        close: () => {
          line.closed = true
        },
      }
    })

    const http = Context.get(yield* Layer.build(lineLayer(silent)), HttpClient.HttpClient)
    const call = Effect.forkChild(Effect.ignore(http.get("http://vibest/api/session")))
    yield* call
    yield* Effect.promise(() => greeted.promise)

    for (let calls = 0; calls < 20 && lines.length === 1; calls++) {
      yield* settle
      yield* TestClock.adjust("15 seconds")
      yield* settle
      yield* call
    }

    yield* settle
    expect(lines.map(({ closed }) => closed)).toEqual([true, false])
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise))
