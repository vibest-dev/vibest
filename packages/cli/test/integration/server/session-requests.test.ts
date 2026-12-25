import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { withHeaders } from "@vibest/client/unix-http"
import { HARNESSES, PI } from "@vibest/core/fakes/harnesses"
import { settled, until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import type { HarnessDefinition } from "@vibest/core/plugin/domains"
import { SessionStore } from "@vibest/core/session/store"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { Request } from "@vibest/schema/request"
import { Effect, Fiber } from "effect"

const OPTIONS: ReadonlyArray<Request.Option> = [
  { optionId: "allow", label: "Yes", effect: "allow" },
  { optionId: "deny", label: "No", effect: "deny" },
]

const asking: HarnessDefinition = {
  ...PI,
  request: ({ type, command }) => {
    const call = String(command)

    if (type !== "ask") return { call }

    const asked = {
      type: "permission",
      toolName: "bash",
      kind: "command",
      title: call,
      detail: call,
      facts: [],
      options: OPTIONS,
    } as const

    return {
      call,
      asks: { asked, answer: (answer) => (answer.type === "option" ? { [answer.optionId]: answer.text ?? "" } : null) },
    }
  },
}

test(
  "the person answers what the harness asks: the harness gets the answer, a request its terminal answered is gone, and a request that does not name the session's own process is refused",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id } = yield* runWorking(repo)
    const running = String(yield* (yield* SessionStore.Service).currentProcessId(id))
    const api = yield* client
    const user = (yield* asCli(api, repo))["server.session"]

    const report = (
      type: "ask" | "settled",
      command: string,
      by: { readonly process?: string } = { process: running },
    ) =>
      withHeaders(
        api["server.hook"]["hook.request"]({
          params: { harness: "pi" },
          payload: JSON.stringify({ type, command }),
        }),
        sessionHeaders({ sessionId: id, ...by }),
      )

    const listed = user["experimental.session.requestList"]({ params: { sessionId: id } }).pipe(
      Effect.map(({ data }) => data),
    )

    assert.strictEqual(failureTag(yield* Effect.exit(report("ask", "npm test", { process: "999" }))), "Forbidden")
    assert.strictEqual(failureTag(yield* Effect.exit(report("ask", "npm test", {}))), "Forbidden")
    const first = yield* Effect.forkScoped(report("ask", "npm test"))
    yield* until(listed, (open) => open.length === 1)
    const second = yield* Effect.forkScoped(report("ask", "npm run build"))
    const open = yield* until(listed, (all) => all.length === 2)
    assert.deepStrictEqual(open[0]!.asked, {
      type: "permission",
      toolName: "bash",
      kind: "command",
      title: "npm test",
      detail: "npm test",
      facts: [],
      options: OPTIONS,
    })

    const answer = (optionId: string) =>
      user["experimental.session.requestReply"]({
        params: { sessionId: id, requestId: open[0]!.requestId },
        payload: { type: "option", optionId, text: "Use bun" },
      })

    assert.strictEqual(failureTag(yield* Effect.exit(answer("always"))), "RequestNotOpen")
    yield* answer("deny")
    assert.deepStrictEqual(yield* Fiber.join(first), { deny: "Use bun" })
    assert.strictEqual(failureTag(yield* Effect.exit(answer("deny"))), "RequestNotOpen")

    yield* report("settled", "npm run build")
    assert.isUndefined(yield* Fiber.join(second))
    yield* settled
    assert.deepStrictEqual(yield* listed, [])

    const agent = (yield* asSession(api, id))["server.session"]
    assert.strictEqual(
      failureTag(yield* Effect.exit(agent["experimental.session.requestList"]({ params: { sessionId: id } }))),
      "Forbidden",
    )
  }),
  { harnesses: [asking, ...HARNESSES.filter((harness) => harness.id !== "pi")] },
)
