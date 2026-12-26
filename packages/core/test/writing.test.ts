import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { Transcript } from "@vibest/core/session/transcript"
import { SessionWriting } from "@vibest/core/session/writing"
import { InvalidCursor } from "@vibest/schema/page"
import { Session } from "@vibest/schema/session"
import { Effect, Fiber, Layer, PubSub, Stream } from "effect"
import { TestClock } from "effect/testing"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const THINKS = { type: "reasoning", text: "" } as const

const says = (text: string) => ({ type: "text", text }) as const

const writer = Effect.fnUntraced(function* (outgrown = false) {
  const recorded = ["Let me look."]
  const ends = yield* PubSub.unbounded<{ readonly data: { readonly sessionId: Session.Id } }>()

  const layer = SessionWriting.layer.pipe(
    Layer.provide([
      Layer.mock(Bus.Service, { subscribe: (() => PubSub.subscribe(ends)) as never }),
      Layer.mock(Transcript.Service, {
        list: (_id, { cursor }) =>
          Effect.suspend(() => {
            const now = `newer:c1:0@${recorded.length}`

            if (outgrown && cursor !== undefined && cursor !== now) return Effect.fail(new InvalidCursor({ cursor }))

            const message = {
              id: "c1:0",
              role: "assistant" as const,
              metadata: { harness: "claude" },
              parts: recorded.map(says),
            }

            return Effect.succeed({ data: cursor === now ? [] : [message], cursor: { previous: now } })
          }),
      }),
    ]),
  )

  const writing = yield* Effect.provide(SessionWriting.Service, yield* Layer.build(layer))

  const follow = Effect.gen(function* () {
    const seen: Array<string> = []

    yield* writing.watch(S).pipe(
      Stream.runForEach(({ type, data }) =>
        Effect.sync(() => {
          const [, block, what] = type.split(".")
          seen.push(`${block} ${data.ordinal} ${"delta" in data ? data.delta : what}`)
        }),
      ),
      Effect.forkScoped,
    )
    yield* TestClock.adjust("1 millis")

    return seen
  })

  const write = (...parts: ReadonlyArray<typeof THINKS | ReturnType<typeof says>>) =>
    Effect.andThen(writing.write(S, { parts }), TestClock.adjust("1 millis"))

  return { recorded, writing, ends, follow, write }
})

describe("the text a session's agent writes", () => {
  it.effect(
    "grows by its new letters; who comes in the middle gets all so far, and no one gets the thinking's words",
    () =>
      Effect.gen(function* () {
        const { recorded, follow, write } = yield* writer()
        const first = yield* follow
        yield* write(THINKS)
        yield* write(THINKS, says("All"))
        const second = yield* follow
        yield* write(THINKS, says("All tests"))
        recorded.push("All tests")
        yield* write()
        yield* write(says("Next"))

        assert.deepStrictEqual(first, [
          "reasoning 0 started",
          "reasoning 0 ended",
          "text 1 started",
          "text 1 All",
          "text 1  tests",
          "text 1 ended",
          "text 2 started",
          "text 2 Next",
        ])
        assert.deepStrictEqual(second, [
          "text 1 started",
          "text 1 All",
          "text 1  tests",
          "text 1 ended",
          "text 2 started",
          "text 2 Next",
        ])
      }).pipe(Effect.scoped),
  )

  it.effect.each([
    { turn: "a turn", outgrown: false },
    { turn: "a turn longer than a page", outgrown: true },
  ])("stays until the transcript has it: $turn", ({ outgrown }) =>
    Effect.gen(function* () {
      const { recorded, follow, write } = yield* writer(outgrown)
      const seen = yield* follow
      yield* write(says("All tests pa"))
      yield* Effect.forkScoped(write())
      yield* TestClock.adjust("300 millis")
      assert.deepStrictEqual(seen, ["text 0 started", "text 0 All tests pa"])

      recorded.push("All tests pass.")
      yield* TestClock.adjust("200 millis")
      assert.strictEqual(seen.at(-1), "text 0 ended")
    }).pipe(Effect.scoped),
  )

  it.effect("lets the harness go on once the transcript has it, also when the end of the turn found that first", () =>
    Effect.gen(function* () {
      const { recorded, writing, ends, follow, write } = yield* writer()
      yield* follow
      yield* write(says("All tests pa"))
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

  it.effect("is not kept while nobody follows; a wait for a client ends when one comes", () =>
    Effect.gen(function* () {
      const { writing, follow, write } = yield* writer()
      assert.deepStrictEqual(yield* writing.write(S, { parts: [says("Al")] }), { watched: false })
      const waits = yield* Effect.forkScoped(writing.write(S, { parts: [] }))
      yield* TestClock.adjust("1 minute")
      assert.isUndefined(waits.pollUnsafe())

      const seen = yield* follow
      assert.deepStrictEqual(yield* Fiber.join(waits), { watched: true })
      assert.deepStrictEqual(seen, [])
      yield* write(says("All"))
      assert.deepStrictEqual(seen, ["text 0 started", "text 0 All"])
    }).pipe(Effect.scoped),
  )

  it.effect("goes when the turn ends and the harness says nothing more; the next turn counts from 0", () =>
    Effect.gen(function* () {
      const { ends, follow, write } = yield* writer()
      const seen = yield* follow
      yield* write(says("I was goi"))
      yield* PubSub.publish(ends, { data: { sessionId: S } })
      yield* TestClock.adjust("3 seconds")
      yield* write(says("Again"))
      assert.deepStrictEqual(seen, [
        "text 0 started",
        "text 0 I was goi",
        "text 0 ended",
        "text 0 started",
        "text 0 Again",
      ])
    }).pipe(Effect.scoped),
  )
})
