import { assert, it } from "@effect/vitest"
import { Transcript } from "@vibest/core/session/transcript"
import { SessionWriting } from "@vibest/core/session/writing"
import { Session } from "@vibest/schema/session"
import type { Transcript as T } from "@vibest/schema/transcript"
import { Effect, Layer, Stream } from "effect"
import { TestClock } from "effect/testing"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const recorded = ["Let me look."]

const layer = SessionWriting.layer.pipe(
  Layer.provide(
    Layer.mock(Transcript.Service, {
      page: () =>
        Effect.sync(() => ({
          messages: [
            {
              id: "c1:0",
              role: "assistant" as const,
              metadata: { harness: "claude" },
              parts: recorded.map((text) => ({ type: "text" as const, text })),
            },
          ],
          turns: [],
          cursor: { before: null, after: "c1:0" },
          replaced: false,
        })),
    }),
  ),
)

it.effect("the sign that the transcript has the text waits until the harness has written it there", () =>
  Effect.gen(function* () {
    const writing = yield* SessionWriting.Service
    const seen: Array<T.Live["parts"]> = []

    yield* writing.watch(S).pipe(
      Stream.runForEach(({ parts }) => Effect.sync(() => seen.push(parts))),
      Effect.forkScoped,
    )
    yield* TestClock.adjust("1 millis")
    const answer = [{ type: "text" as const, text: "All tests pa" }]
    yield* writing.write(S, { parts: answer })
    yield* Effect.forkScoped(writing.write(S, { parts: [] }))
    yield* TestClock.adjust("300 millis")
    assert.deepStrictEqual(seen, [answer], "the text stays while the record does not have it")

    recorded.push("All tests pass.")
    yield* TestClock.adjust("200 millis")
    assert.deepStrictEqual(seen, [answer, []])
  }).pipe(Effect.provide(layer)),
)
