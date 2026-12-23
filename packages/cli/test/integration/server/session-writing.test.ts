import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { withHeaders } from "@vibest/client/unix-http"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { Transcript } from "@vibest/schema/transcript"
import { Effect, Stream } from "effect"

test(
  "a client that shows a session follows what its agent writes; one that shows another session does not",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id } = yield* runWorking(repo)
    const other = yield* runWorking(repo)
    const api = yield* client
    const user = (yield* asCli(api, repo))["server.session"]

    const write = (sessionId: string, ...texts: ReadonlyArray<string>) =>
      withHeaders(
        api["server.hook"]["hook.live"]({
          params: { harness: "pi" },
          payload: { parts: texts.map((text) => ({ type: "text", text })) },
        }),
        sessionHeaders({ sessionId }),
      )

    assert.deepStrictEqual(yield* write(id, "I am"), { watched: false })

    const seen: Array<Transcript.Live> = []
    const stream = yield* user["experimental.session.transcript.live"]({ params: { sessionId: id } })
    yield* stream.pipe(
      Stream.runForEach((live) => Effect.sync(() => seen.push(live))),
      Effect.forkScoped,
    )
    const count = Effect.sync(() => seen.length)
    yield* until(count, (n) => n === 1)

    assert.deepStrictEqual(yield* write(other.id, "Something else"), { watched: false })
    assert.deepStrictEqual(yield* write(id, "I am done"), { watched: true })
    yield* until(count, (n) => n === 2)
    yield* write(id)
    yield* until(count, (n) => n === 3)
    assert.deepStrictEqual(
      seen.map(({ parts }) => parts.map((part) => part.text)),
      [["I am"], ["I am done"], []],
    )

    const agent = (yield* asSession(api, id))["server.session"]
    assert.strictEqual(
      failureTag(yield* Effect.exit(agent["experimental.session.transcript.live"]({ params: { sessionId: id } }))),
      "Forbidden",
    )
  }),
)
