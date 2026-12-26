import { assert } from "@effect/vitest"
import { asCli, asSession, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { withHeaders } from "@vibest/client/unix-http"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { EventStream } from "@vibest/schema/event-stream"
import type { Session } from "@vibest/schema/session"
import { Effect, Stream } from "effect"

const WRITTEN: ReadonlySet<string> = new Set(EventStream.WritingEvents.map(({ type }) => type))

test(
  "the user who follows a session gets the text its agent writes; who follows another, follows all or is an agent does not",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id } = yield* runWorking(repo)
    const other = yield* runWorking(repo)
    const api = yield* client

    const write = (sessionId: string, ...texts: ReadonlyArray<string>) =>
      withHeaders(
        api["server.hook"]["hook.live"]({
          params: { harness: "pi" },
          payload: { parts: texts.map((text) => ({ type: "text", text })) },
        }),
        sessionHeaders({ sessionId }),
      )

    const following = (as: Effect.Success<ReturnType<typeof asCli>>, sessionId?: Session.Id) =>
      Effect.gen(function* () {
        const seen: Array<EventStream.Item> = []
        const stream = yield* as["server.event"]["event.subscribe"]({ query: { sessionId } })
        yield* stream.pipe(
          Stream.runForEach((event) => Effect.sync(() => seen.push(event))),
          Effect.forkScoped,
        )
        const written = Effect.sync(() => seen.filter(({ type }) => WRITTEN.has(type)))
        yield* until(
          Effect.sync(() => seen.length),
          (n) => n > 0,
        )

        return { seen, written }
      })

    const user = yield* asCli(api, repo)
    assert.deepStrictEqual(yield* write(id, "I am"), { watched: false })
    const everything = yield* following(user)
    const agent = yield* following(yield* asSession(api, other.id), id)
    assert.deepStrictEqual(yield* write(id, "I am d"), { watched: false })

    const followed = yield* following(user, id)
    yield* until(followed.written, (events) => events.length === 2)
    assert.deepStrictEqual(yield* write(other.id, "Something else"), { watched: false })
    assert.deepStrictEqual(yield* write(id, "I am done"), { watched: true })
    yield* write(id)
    const written = yield* until(followed.written, (events) => events.length === 4)

    assert.strictEqual(followed.seen[0]?.type, "server.connected")
    assert.deepStrictEqual(
      written.map(({ type, data }) => ({ type, data })),
      [
        { type: "session.text.started", data: { sessionId: id, ordinal: 0 } },
        { type: "session.text.delta", data: { sessionId: id, ordinal: 0, delta: "I am d" } },
        { type: "session.text.delta", data: { sessionId: id, ordinal: 0, delta: "one" } },
        { type: "session.text.ended", data: { sessionId: id, ordinal: 0 } },
      ],
    )
    assert.deepStrictEqual(yield* everything.written, [])
    assert.deepStrictEqual(yield* agent.written, [])
  }),
)
