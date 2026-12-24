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
import type { Chat } from "@vibest/schema/chat"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

const FACTS: Chat.Facts = {
  model: { provider: null, model: "fake-model" },
  effort: "high",
  efforts: ["low", "high"],
  context: { tokens: 4200, window: 200_000 },
  commands: [{ name: "review", description: "Review the change" }],
  terminalCommands: ["quit"],
}

const LOW = { type: "effort", effort: "low" } as const

const REVIEW = { type: "command", name: "review", args: "the plan" } as const

const chatting = Effect.gen(function* () {
  const repo = yield* makeRepository
  const { id } = yield* runWorking(repo)
  const sessionStore = yield* SessionStore.Service
  const inbox = yield* Inbox.Service
  const api = yield* client
  const user = (yield* asCli(api, repo))["server.session"]
  const params = { sessionId: id }
  const process = (yield* sessionStore.currentProcessId(id))!

  const report = (payload: Chat.Report, from = process) =>
    withHeaders(
      api["server.hook"]["hook.chat"]({ params: { harness: "pi" }, payload }),
      sessionHeaders({ sessionId: id, process: String(from) }),
    )

  const endTurn = Effect.gen(function* () {
    const execution = (yield* sessionStore.openExecution(id))!
    yield* sessionStore.closeExecution(id, execution, "completed", {})
  })

  return {
    api,
    repo,
    id,
    inbox,
    process,
    report,
    endTurn,
    read: user["experimental.session.chat"]({ params }),
    change: (payload: Chat.Control) => user["experimental.session.control"]({ params, payload }),
  }
})

const options = { harnesses: [{ ...PI, changes: "session" as const }, ...HARNESSES.filter(({ id }) => id !== "pi")] }

test(
  "the person sees what the harness runs with, changes it, and learns what became of the change",
  Effect.gen(function* () {
    const { api, id, inbox, process, report, read, change } = yield* chatting

    assert.deepInclude(yield* read, { context: null, commands: [], changes: null, controls: [] })
    assert.strictEqual(
      failureTag(yield* Effect.exit(change(LOW))),
      "ControlNotOffered",
      "the harness has reported nothing",
    )

    yield* report(FACTS)
    assert.deepStrictEqual(yield* read, { ...FACTS, efforts: ["low", "high"], changes: "session", controls: [] })

    for (const refused of [
      { type: "effort", effort: "max" },
      { type: "model", provider: null, model: "not-listed" },
      { type: "command", name: "quit", args: "" },
    ] as const)
      assert.strictEqual(failureTag(yield* Effect.exit(change(refused))), "ControlNotOffered")

    const effort = yield* change(LOW)
    const model = yield* change({ type: "model", provider: null, model: "fake-strong" })
    assert.deepStrictEqual([effort.status, model.status], ["waiting", "waiting"])
    assert.deepStrictEqual(yield* inbox.wait(id, process), {
      controls: [effort, model].map((asked) => ({ controlId: asked.controlId, control: asked.control })),
    })

    yield* report({ ...FACTS, effort: "low" })
    yield* report({ outcome: { controlId: effort.controlId, status: "done", text: null } })
    yield* report({ outcome: { controlId: model.controlId, status: "failed", text: "No key" } })
    assert.deepInclude(yield* read, {
      model: FACTS.model,
      effort: "low",
      controls: [
        { ...effort, status: "done" },
        { ...model, status: "failed", text: "No key" },
      ],
    })

    const agent = (yield* asSession(api, id))["server.session"]
    assert.strictEqual(
      failureTag(yield* Effect.exit(agent["experimental.session.chat"]({ params: { sessionId: id } }))),
      "Forbidden",
    )
  }),
  options,
)

test(
  "a change belongs to the process it was asked of: no other session and no later start gets it, and it ends with it",
  Effect.gen(function* () {
    const { repo, id, inbox, process, report, read, change } = yield* chatting
    const other = yield* runWorking(repo)
    yield* report(FACTS)
    const low = yield* change(LOW)

    const nothingFor = (session: typeof id, from: number) =>
      Effect.gen(function* () {
        const held = yield* Effect.forkChild(inbox.wait(session, from))
        yield* TestClock.adjust("1 second")
        assert.isUndefined(held.pollUnsafe())
        yield* Fiber.interrupt(held)
      })

    yield* nothingFor(other.id, process)
    assert.deepInclude(yield* read, { controls: [low] })

    const next = yield* nextProcess(id)
    const controls = [{ ...low, status: "failed" as const, text: "The agent stopped before it was done" }]
    yield* until(read, (chat) => chat.controls.some(({ status }) => status === "failed"))
    assert.deepInclude(yield* read, { changes: null, controls })
    yield* nothingFor(id, next)

    yield* report({ ...FACTS, effort: "low" }, process)
    assert.deepInclude(yield* read, { changes: null, controls }, "the ended process says nothing about this one")
    yield* report(FACTS, next)
    assert.deepInclude(yield* read, { changes: "session", controls })
  }),
  options,
)

test(
  "a command waits until the turn has ended, and a change that nobody takes has failed",
  Effect.gen(function* () {
    const { id, inbox, process, report, endTurn, read, change } = yield* chatting
    yield* report(FACTS)
    const review = yield* change(REVIEW)

    const held = yield* Effect.forkChild(inbox.wait(id, process))
    yield* TestClock.adjust("20 seconds")
    assert.isUndefined(held.pollUnsafe())
    assert.deepInclude(yield* read, { controls: [review] })
    yield* endTurn
    assert.deepStrictEqual(yield* Fiber.join(held), { controls: [{ controlId: review.controlId, control: REVIEW }] })

    const low = yield* change(LOW)
    yield* TestClock.adjust("11 seconds")

    const { controls } = yield* until(read, (chat) => chat.controls.some(({ status }) => status === "failed"))
    assert.deepStrictEqual(controls, [review, { ...low, status: "failed", text: "The agent did not take it" }])
  }),
  options,
)

test(
  "the efforts of a harness that does not report them are those of the model in use, and none when it is not listed",
  Effect.gen(function* () {
    const { report, read } = yield* chatting
    yield* report({ ...FACTS, efforts: null, model: { provider: null, model: "fake-strong-1" } })
    assert.deepInclude(yield* read, { efforts: ["low", "max"], model: { provider: null, model: "fake-strong" } })
    yield* report({ ...FACTS, efforts: null, model: { provider: null, model: "custom" } })
    assert.deepInclude(yield* read, { efforts: [], model: { provider: null, model: "custom" } })
  }),
  options,
)
