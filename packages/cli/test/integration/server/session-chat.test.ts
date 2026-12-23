import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { withHeaders } from "@vibest/client/unix-http"
import { HARNESSES, PI } from "@vibest/core/fakes/harnesses"
import { makeRepository } from "@vibest/core/fakes/repository"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { Chat } from "@vibest/schema/chat"
import { Effect } from "effect"

const FACTS: Chat.Facts = {
  model: { provider: "zai", model: "glm-5.4" },
  effort: "high",
  efforts: ["low", "high"],
  context: { tokens: 4200, window: 200_000 },
  commands: [{ name: "compact", description: "Compact the conversation" }],
}

test(
  "the person sees what the harness runs with and changes it: the harness gets each change once, and one it does not offer is refused",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id } = yield* runWorking(repo)
    const api = yield* client
    const user = (yield* asCli(api, repo))["server.session"]
    const params = { sessionId: id }
    const read = user["experimental.session.chat"]({ params })
    const change = (payload: Chat.Control) => user["experimental.session.control"]({ params, payload })
    const headers = sessionHeaders({ sessionId: id })

    assert.deepInclude(yield* read, { context: null, commands: [], changes: null })
    assert.strictEqual(
      failureTag(yield* Effect.exit(change({ type: "effort", effort: "low" }))),
      "ControlNotOffered",
      "the harness has reported nothing",
    )

    yield* withHeaders(api["server.hook"]["hook.chat"]({ params: { harness: "pi" }, payload: FACTS }), headers)
    assert.deepStrictEqual(yield* read, { ...FACTS, changes: "session" })
    assert.strictEqual(failureTag(yield* Effect.exit(change({ type: "effort", effort: "max" }))), "ControlNotOffered")

    const compact = { type: "command", name: "compact", args: "keep the plan" } as const
    yield* change({ type: "effort", effort: "low" })
    yield* change(compact)
    const wait = withHeaders(api["server.inbox"]["inbox.wait"](), headers)
    assert.deepStrictEqual(yield* wait, { ready: false, control: { type: "effort", effort: "low" } })
    assert.deepStrictEqual(yield* wait, { ready: false, control: compact })

    const agent = (yield* asSession(api, id))["server.session"]
    assert.strictEqual(failureTag(yield* Effect.exit(agent["experimental.session.chat"]({ params }))), "Forbidden")
  }),
  { harnesses: [{ ...PI, changes: "session" }, ...HARNESSES.filter((harness) => harness.id !== "pi")] },
)
