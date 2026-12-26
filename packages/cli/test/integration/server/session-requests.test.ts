import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking, sqlNotices } from "@vibest/cli/fakes/sessions-helpers"
import { withHeaders } from "@vibest/client/unix-http"
import { HARNESSES, PI } from "@vibest/core/fakes/harnesses"
import { settled, until, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import type { HarnessDefinition } from "@vibest/core/plugin/domains"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { SessionId } from "@vibest/schema/id"
import type { Permission } from "@vibest/schema/permission"
import type { Request } from "@vibest/schema/request"
import { Effect, Fiber, Stream } from "effect"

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

const reporting =
  (api: Effect.Success<typeof client>, sessionId: SessionId, process: string) =>
  (type: "ask" | "settled", command: string, by: { readonly process?: string } = { process }) =>
    withHeaders(
      api["server.hook"]["hook.request"]({
        params: { harness: "pi" },
        payload: JSON.stringify({ type, command }),
      }),
      sessionHeaders({ sessionId, ...by }),
    )

test(
  "the person answers what the harness asks: the harness gets the answer, a request its terminal answered is gone, and a request that does not name the session's own process is refused",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id } = yield* runWorking(repo)
    const running = String(yield* (yield* SessionStore.Service).currentProcessId(id))
    const api = yield* client
    const user = (yield* asCli(api, repo))["server.session"]

    const report = reporting(api, id, running)

    const listed = user["experimental.session.permission.list"]({ params: { sessionId: id } }).pipe(
      Effect.map(({ data }) => data),
    )

    assert.strictEqual(failureTag(yield* Effect.exit(report("ask", "npm test", { process: "999" }))), "Forbidden")
    assert.strictEqual(failureTag(yield* Effect.exit(report("ask", "npm test", {}))), "Forbidden")
    const first = yield* Effect.forkScoped(report("ask", "npm test"))
    yield* until(listed, (open) => open.length === 1)
    const second = yield* Effect.forkScoped(report("ask", "npm run build"))
    const open = yield* until(listed, (all) => all.length === 2)
    assert.deepStrictEqual(open[0], {
      id: open[0]!.id,
      action: "command",
      title: "npm test",
      detail: "npm test",
      facts: [],
      always: null,
    })

    const answer = (decision: Permission.Decision) =>
      user["experimental.session.permission.reply"]({
        params: { sessionId: id, requestId: open[0]!.id },
        payload: { decision, message: "Use bun" },
      })

    assert.strictEqual(failureTag(yield* Effect.exit(answer("always"))), "PermissionNotFound")
    yield* answer("reject")
    assert.deepStrictEqual(yield* Fiber.join(first), { deny: "Use bun" })
    assert.strictEqual(failureTag(yield* Effect.exit(answer("reject"))), "PermissionNotFound")

    yield* report("settled", "npm run build")
    assert.isUndefined(yield* Fiber.join(second))
    yield* settled
    assert.deepStrictEqual(yield* listed, [])

    const agent = (yield* asSession(api, id))["server.session"]
    assert.strictEqual(
      failureTag(yield* Effect.exit(agent["experimental.session.permission.list"]({ params: { sessionId: id } }))),
      "Forbidden",
    )
  }),
  { harnesses: [asking, ...HARNESSES.filter((harness) => harness.id !== "pi")] },
)

test(
  "a session needs an answer while a request is open, and the event stream says so when it appears and when it goes",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id } = yield* runWorking(repo)
    const running = String(yield* (yield* SessionStore.Service).currentProcessId(id))
    const api = yield* client
    const user = yield* asCli(api, repo)
    const report = reporting(api, id, running)
    const heard: Array<string | null | undefined> = []

    yield* user["server.event"]["event.subscribe"]({ query: { types: ["session.updated"] } }).pipe(
      Effect.flatMap((stream) =>
        Stream.runForEach(stream, (event) =>
          Effect.sync(() => {
            if (event.type === "server.connected") heard.push("connected")
            else if (event.type === "session.updated" && event.data.session.sessionId === id)
              heard.push(event.data.session.needs)
          }),
        ),
      ),
      Effect.forkScoped,
    )

    const last = Effect.sync(() => heard.at(-1))

    const needs = user["server.session"]
      ["session.get"]({ params: { sessionId: id } })
      .pipe(Effect.map(({ session }) => session.needs))

    yield* until(last, (said) => said === "connected")
    assert.isNull(yield* needs)

    const asked = yield* Effect.forkScoped(report("ask", "npm test"))
    yield* until(last, (said) => said === "answer")
    assert.strictEqual(yield* needs, "answer")

    yield* report("settled", "npm test")
    yield* Fiber.join(asked)
    yield* until(last, (said) => said === null)
    assert.isNull(yield* needs)
  }),
  { harnesses: [asking, ...HARNESSES.filter((harness) => harness.id !== "pi")] },
)

test(
  "the parent of a blocked session reads what it asks the user, also when the request comes after the status, and only that it is blocked when the harness does not say",
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const repo = yield* makeRepository
    const { id, sessions } = yield* runWorking(repo)
    const running = String(yield* (yield* SessionStore.Service).currentProcessId(id))
    const api = yield* client
    const user = (yield* asCli(api, repo))["server.session"]
    const report = reporting(api, id, running)

    const terminalSays = (status: "working" | "blocked") =>
      herdr.updateAgent(id, (agent) => ({ ...agent, status })).pipe(Effect.andThen(sessions.check(id)))

    const notices = (count: number) => untilVirtual(sqlNotices(id), (all) => all.length === count)

    yield* terminalSays("blocked")
    yield* settled
    assert.deepStrictEqual(yield* sqlNotices(id), [])
    const asked = yield* Effect.forkScoped(report("ask", "mkdir made-by-d\nls"))
    yield* until(
      user["experimental.session.permission.list"]({ params: { sessionId: id } }),
      ({ data }) => data.length === 1,
    )
    const [told] = yield* notices(1)
    assert.match(
      told!,
      /^ses_\w+ \(task\) waits for the user since \d\d:\d\d: bash "mkdir made-by-d ls"\. Only the user can answer, in its pane or in the app\.$/,
    )

    yield* report("settled", "mkdir made-by-d\nls")
    yield* Fiber.join(asked)
    yield* terminalSays("working")
    yield* terminalSays("blocked")
    const [, plain] = yield* notices(2)
    assert.match(plain!, /^ses_\w+ \(task\) \(pi\) is reported blocked by its terminal runtime since \d\d:\d\d$/)
  }),
  { harnesses: [asking, ...HARNESSES.filter((harness) => harness.id !== "pi")] },
)
