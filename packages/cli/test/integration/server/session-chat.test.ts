import { assert } from "@effect/vitest"
import { asCli, asSession, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { nextProcess, runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { withHeaders } from "@vibest/client/unix-http"
import { HARNESSES, PI } from "@vibest/core/fakes/harnesses"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Inbox } from "@vibest/core/inbox"
import { SessionStore } from "@vibest/core/session/store"
import { sessionHeaders } from "@vibest/protocol/protocol"
import type { HarnessState } from "@vibest/schema/harness-state"
import type { SessionModel } from "@vibest/schema/session-model"
import { Effect, Fiber, Predicate } from "effect"
import { TestClock } from "effect/testing"

const FAKE = { providerId: null, id: "fake-model", variant: "high" }

const USAGE = { window: { measured: 4200, limit: 200_000 } }

const REVIEW = { name: "review", description: "Review the change", terminal: false }

const QUIT = { name: "quit", description: "", terminal: true }

const chatting = Effect.gen(function* () {
  const repo = yield* makeRepository
  const { id } = yield* runWorking(repo)
  const sessionStore = yield* SessionStore.Service
  const inbox = yield* Inbox.Service
  const api = yield* client
  const caller = yield* asCli(api, repo)
  const user = caller["server.session"]
  const params = { sessionId: id }
  const process = (yield* sessionStore.currentProcessId(id))!

  const report = (payload: HarnessState.Report, from = process, harness = "pi") =>
    withHeaders(
      api["server.hook"]["hook.state"]({ params: { harness }, payload }),
      sessionHeaders({ sessionId: id, process: String(from) }),
    )

  const model = Effect.map(user["session.get"]({ params }), ({ session }) => [
    session.provider,
    session.model,
    session.variant,
  ])

  const usage = Effect.map(user["experimental.session.contextUsage"]({ params }), ({ data }) => data)

  const commands = Effect.map(
    caller["server.command"]["experimental.command.list"]({ query: params }),
    ({ data }) => data,
  )

  const switchModel = (id: string, variant?: string) =>
    user["experimental.session.switchModel"]({
      params,
      payload: { model: { providerId: null, id, ...(variant !== undefined && { variant }) } },
    })

  const askedOn = (from = process) =>
    Effect.map(
      inbox.wait(id, from),
      (waited) => (Predicate.isObject(waited) && "switchModel" in waited ? waited.switchModel : undefined)!,
    )

  const asked = askedOn()

  const switching = (...choice: Parameters<typeof switchModel>) =>
    Effect.gen(function* () {
      const answer = yield* Effect.forkChild(Effect.flip(switchModel(...choice)))

      return { asked: yield* asked, answer: Effect.map(Fiber.join(answer), String) }
    })

  const refusal = <E extends { readonly message: string }>(answer: Effect.Effect<void, E>) =>
    Effect.map(Effect.flip(answer), ({ message }) => message)

  return {
    api,
    id,
    process,
    params,
    user,
    report,
    model,
    usage,
    commands,
    switchModel,
    asked,
    askedOn,
    switching,
    refusal,
  }
})

const options = {
  harnesses: [{ ...PI, switchModel: "session" as const }, ...HARNESSES.filter(({ id }) => id !== "pi")],
}

test(
  "the person sees the model, the context and the commands the harness reports, until its process ends",
  Effect.gen(function* () {
    const { api, id, params, report, model, usage, commands, process } = yield* chatting
    assert.deepStrictEqual([yield* usage, yield* commands], [null, []], "the harness has reported nothing")

    yield* report({ model: FAKE, usage: USAGE, commands: [REVIEW, QUIT] })
    yield* report({ model: { ...FAKE, variant: "low" } })
    assert.deepStrictEqual(yield* model, [null, "fake-model", "low"])
    assert.deepStrictEqual([yield* usage, yield* commands], [USAGE, [REVIEW, QUIT]], "what did not change stays")

    yield* report({ model: { providerId: null, id: "fake-strong-1", variant: null } })
    assert.deepStrictEqual(yield* model, [null, "fake-strong", null], "under the name of the list of models")

    const agent = (yield* asSession(api, id))["server.session"]
    assert.strictEqual(
      failureTag(yield* Effect.exit(agent["experimental.session.contextUsage"]({ params }))),
      "Forbidden",
    )

    const next = yield* nextProcess(id)
    yield* until(commands, (list) => list.length === 0)
    assert.strictEqual(failureTag(yield* Effect.exit(report({ usage: USAGE }, process))), "Forbidden")
    assert.isNull(yield* usage, "the ended process says nothing about this one")
    yield* report({ usage: USAGE }, next)
    assert.deepStrictEqual(yield* usage, USAGE)
  }),
  options,
)

test(
  "what a new harness reports before a handoff is done shows once the session runs in it",
  Effect.gen(function* () {
    const { id, report, model, usage, commands } = yield* chatting
    const sessionStore = yield* SessionStore.Service
    yield* report({ model: FAKE, commands: [QUIT] })

    const { runtime } = (yield* sessionStore.getSession(id))!.process!
    const next = yield* sessionStore.startCandidate(id, { harness: "claude", runtime })
    yield* report({ model: { ...FAKE, id: "fake-strong" }, commands: [REVIEW] }, next, "claude")
    assert.deepStrictEqual([yield* model, yield* commands], [[null, "fake-model", "high"], [QUIT]])

    yield* sessionStore.switchCarrier(
      id,
      { harness: "claude", runtime, processId: next, actor: { type: "user" } },
      undefined,
      "handed off",
    )
    yield* until(commands, (list) => list[0]?.name === "review")
    yield* report({ usage: USAGE }, next, "claude")
    assert.deepStrictEqual([yield* model, yield* usage], [[null, "fake-strong", "high"], USAGE])
  }),
  options,
)

test(
  "a switch of the model answers once the harness has made it, or with the reason it gives",
  Effect.gen(function* () {
    const { id, report, model, switchModel, asked, switching, refusal } = yield* chatting
    assert.match(yield* refusal(switchModel("fake-strong")), /has not said yet which model/)
    yield* report({ commands: [REVIEW] })
    assert.match(yield* refusal(switchModel("fake-strong")), /has not said yet which model/)
    yield* report({ model: FAKE })
    yield* switchModel("fake-model", "high")

    const made = yield* Effect.forkChild(switchModel("fake-strong", "max"))
    const taken = yield* asked
    assert.deepInclude(taken, { model: { providerId: null, id: "fake-strong" }, variant: "max" })
    assert.isUndefined(made.pollUnsafe())
    const strong: SessionModel.InUse = { providerId: null, id: "fake-strong", variant: "max" }
    yield* report({ model: strong, switched: { switchId: taken.switchId, failure: null } })
    yield* Fiber.join(made)
    assert.deepStrictEqual(yield* model, [null, "fake-strong", "max"])

    const refused = yield* switching("fake-strong", "low")
    assert.deepInclude(refused.asked, { model: null, variant: "low" }, "the model in use stays")
    yield* report({ switched: { switchId: refused.asked.switchId, failure: "Not now" } })
    assert.match(yield* refused.answer, /ModelNotSwitched.*Not now/s)

    const silent = yield* switching("fake-model")
    yield* TestClock.adjust("31 seconds")
    assert.match(yield* silent.answer, /The agent did not answer/)

    const stopped = yield* switching("fake-model")
    yield* nextProcess(id)
    assert.match(yield* stopped.answer, /The agent stopped before it was done/)
  }),
  options,
)

test(
  "a harness that can switch without a model allows it once reported, and refuses after a handoff until the new process reports",
  Effect.gen(function* () {
    const { id, report, model, commands, switchModel, asked, askedOn, refusal } = yield* chatting
    const sessionStore = yield* SessionStore.Service

    assert.match(yield* refusal(switchModel("fake-strong")), /has not said yet which model/)

    yield* report({ commands: [REVIEW] })
    const made = yield* Effect.forkChild(switchModel("fake-strong"))
    const taken = yield* asked
    assert.deepInclude(taken, { model: { providerId: null, id: "fake-strong" }, variant: null })
    yield* report({
      model: { providerId: null, id: "fake-strong", variant: null },
      switched: { switchId: taken.switchId, failure: null },
    })
    yield* Fiber.join(made)
    assert.deepStrictEqual(yield* model, [null, "fake-strong", null])

    const { runtime } = (yield* sessionStore.getSession(id))!.process!
    const next = yield* sessionStore.startCandidate(id, { harness: "pi", runtime })
    yield* sessionStore.switchCarrier(
      id,
      { harness: "pi", runtime, processId: next, actor: { type: "user" } },
      undefined,
      "handed off",
    )
    yield* until(commands, (list) => list.length === 0)
    assert.match(yield* refusal(switchModel("fake-model")), /has not said yet which model/)

    yield* report({ commands: [QUIT] }, next)
    const nextMade = yield* Effect.forkChild(switchModel("fake-model"))
    const nextTaken = yield* askedOn(next)
    assert.deepInclude(nextTaken, { model: { providerId: null, id: "fake-model" }, variant: null })
    yield* report({ model: FAKE, switched: { switchId: nextTaken.switchId, failure: null } }, next)
    yield* Fiber.join(nextMade)
    assert.deepStrictEqual(yield* model, [null, "fake-model", "high"])
  }),
  {
    harnesses: [
      { ...PI, switchModel: "session" as const, switchWithoutModel: true },
      ...HARNESSES.filter(({ id }) => id !== "pi"),
    ],
  },
)

test(
  "a command is accepted when the harness lists it for the chat, and Send now moves a message into the turn",
  Effect.gen(function* () {
    const { params, user, report } = yield* chatting
    yield* report({ commands: [REVIEW, QUIT] })

    const command = (name: string) =>
      user["experimental.session.command"]({ params, payload: { name, text: "the plan" } })

    assert.strictEqual(failureTag(yield* Effect.exit(command("nope"))), "CommandNotFound")
    assert.strictEqual(failureTag(yield* Effect.exit(command("quit"))), "CommandNeedsTerminal")
    yield* command("review")
    const items = Effect.map(user["experimental.session.inbox.list"]({ params }), ({ data }) => data)
    const review = (yield* items).at(-1)!
    assert.deepInclude(review, { payload: { text: "/review the plan", files: [] }, delivery: "queue" })

    yield* user["session.send"]({ headers: {}, params, payload: { text: "Look here first" } })
    const inboxId = (yield* items).at(-1)!.id
    yield* user["experimental.session.inbox.update"]({ params: { ...params, inboxId }, payload: { delivery: "steer" } })
    assert.deepInclude((yield* items).at(-1), { id: inboxId, delivery: "steer" })
  }),
  { harnesses: [{ ...PI, delivery: "pull" }, ...HARNESSES.filter(({ id }) => id !== "pi")] },
)
