import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Effect } from "effect"

test(
  "the person reads what a session asks: an empty list while it asks nothing, and only the person may read it",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id } = yield* runWorking(repo)
    const api = yield* client
    const user = (yield* asCli(api, repo))["server.session"]
    const agent = (yield* asSession(api, id))["server.session"]

    assert.deepStrictEqual(yield* user["experimental.session.request.list"]({ params: { sessionId: id } }), {
      data: [],
      cursor: {},
    })

    const reply = user["experimental.session.request.reply"]({
      params: { sessionId: id, requestId: "req_1" },
      payload: { type: "option", optionId: "allow" },
    })

    assert.strictEqual(failureTag(yield* Effect.exit(reply)), "RequestNotOpen")

    assert.strictEqual(
      failureTag(yield* Effect.exit(agent["experimental.session.request.list"]({ params: { sessionId: id } }))),
      "Forbidden",
    )
  }),
)
