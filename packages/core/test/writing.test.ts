import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { Transcript } from "@vibest/core/session/transcript"
import { SessionWriting } from "@vibest/core/session/writing"
import { Session } from "@vibest/schema/session"
import { Effect, Layer, PubSub, Stream } from "effect"
import { TestClock } from "effect/testing"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const writer = Effect.fnUntraced(function* (outgrown = false) {
  const recorded = ["Let me look."]
  const ends = yield* PubSub.unbounded<{ readonly data: { readonly sessionId: Session.Id } }>()

  const layer = SessionWriting.layer.pipe(
    Layer.provide([
      Layer.mock(Bus.Service, { subscribe: (() => PubSub.subscribe(ends)) as never }),
      Layer.mock(Transcript.Service, {
        page: (_id, { after }) =>
          Effect.sync(() => {
            const now = `c1:0@${recorded.length}`

            const message = {
              id: "c1:0",
              role: "assistant" as const,
              metadata: { harness: "claude" },
              parts: recorded.map((text) => ({ type: "text" as const, text })),
            }

            return {
              messages: after === now ? [] : [message],
              cursor: { before: null, after: now },
              replaced: outgrown && after !== undefined && after !== now,
            }
          }),
      }),
    ]),
  )

  const writing = yield* Effect.provide(SessionWriting.Service, yield* Layer.build(layer))
  const seen: Array<string> = []

  yield* writing.watch(S).pipe(
    Stream.runForEach(({ parts }) => Effect.sync(() => seen.push(parts.map((part) => part.text).join("|")))),
    Effect.forkScoped,
  )
  yield* TestClock.adjust("1 millis")

  return { recorded, writing, ends, seen, says: (text: string) => ({ parts: [{ type: "text" as const, text }] }) }
})

describe("the text a session's agent writes", () => {
  it.effect.each([
    { turn: "a turn", outgrown: false },
    { turn: "a turn longer than a page", outgrown: true },
  ])("stays until the transcript has it: $turn", ({ outgrown }) =>
    Effect.gen(function* () {
      const { recorded, writing, seen, says } = yield* writer(outgrown)
      yield* writing.write(S, says("All tests pa"))
      yield* Effect.forkScoped(writing.write(S, { parts: [] }))
      yield* TestClock.adjust("300 millis")
      assert.deepStrictEqual(seen, ["", "All tests pa"])

      recorded.push("All tests pass.")
      yield* TestClock.adjust("200 millis")
      assert.deepStrictEqual(seen, ["", "All tests pa", ""])
    }).pipe(Effect.scoped),
  )

  it.effect("lets the harness go on once the transcript has it, also when the end of the turn found that first", () =>
    Effect.gen(function* () {
      const { recorded, writing, ends, says } = yield* writer()
      yield* writing.write(S, says("All tests pa"))
      yield* PubSub.publish(ends, { data: { sessionId: S } })
      yield* TestClock.adjust("1 millis")
      const cleared = yield* Effect.forkScoped(writing.write(S, { parts: [] }))
      yield* TestClock.adjust("300 millis")
      assert.isUndefined(cleared.pollUnsafe())

      recorded.push("All tests pass.")
      yield* TestClock.adjust("200 millis")
      assert.isDefined(cleared.pollUnsafe())
    }).pipe(Effect.scoped),
  )

  it.effect("goes when the turn ends and the harness says nothing more", () =>
    Effect.gen(function* () {
      const { writing, ends, seen, says } = yield* writer()
      yield* writing.write(S, says("I was goi"))
      yield* PubSub.publish(ends, { data: { sessionId: S } })
      yield* TestClock.adjust("3 seconds")
      assert.deepStrictEqual(seen, ["", "I was goi", ""])
    }).pipe(Effect.scoped),
  )
})
