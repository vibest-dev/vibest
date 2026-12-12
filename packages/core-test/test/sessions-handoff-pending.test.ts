import { assert } from "@effect/vitest"
import { exitedAt } from "@vibest/core/database/rows"
import { Admission } from "@vibest/core/dispatch/admission"
import { InboxStore } from "@vibest/core/inbox/store"
import { IssueStore } from "@vibest/core/issue/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { makeRepository } from "@vibest/testkit/session"
import { readyCandidates, runInput, test } from "@vibest/testkit/sessions-helpers"
import { Effect, Exit, Fiber } from "effect"
import { TestClock } from "effect/testing"

import { settled, until, writeEnd } from "../../core/fakes/observe.ts"

const modelText = (
  opens: ReadonlyArray<{ readonly argv: ReadonlyArray<string> }>,
  sent: ReadonlyArray<{ readonly text?: string }>,
) => [
  ...opens.map((call) => call.argv.at(-1) ?? ""),
  ...sent.flatMap((call) => (call.text === undefined ? [] : [call.text])),
]

const times = (text: string, part: string) => text.split(part).length - 1

test(
  "a handoff after a failed start delivers the instructions and the task once, inside the notice",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    const repo = yield* makeRepository
    yield* runtime.seedAgent("test/coord")
    const input = yield* runInput(repo, "pi")
    const held = yield* runtime.hold("open")
    const { sessionId: id } = yield* sessions.run({ ...input, prompt: "failed-start-marker" })
    yield* held.reached
    yield* held.release("failed")
    yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)

    const before = {
      opens: (yield* runtime.callsTo("open")).length,
      sends: (yield* runtime.callsTo("send")).length,
    }

    yield* TestClock.adjust("1 second")
    yield* sessions.handoff(id, { harness: "grok" }, { type: "user" })
    yield* TestClock.adjust("1 second")
    yield* sessions.send(id, "wake-after-failure")
    yield* until(sessionStore.getSession(id), (row) => row !== undefined && (row.process?.placedAt ?? null) !== null)
    const open = yield* sessionStore.openExecution(id)
    yield* writeEnd(id, "grok", { text: "done", ...(open !== undefined && { executionId: open }) })
    yield* runtime.endExecution(id)
    yield* sessions.check(id)
    yield* settled

    const joined = modelText(
      (yield* runtime.callsTo("open")).slice(before.opens),
      (yield* runtime.callsTo("send")).slice(before.sends),
    ).join("\n\n")

    assert.strictEqual(times(joined, "## Session facts"), 1)
    assert.strictEqual(times(joined, "failed-start-marker"), 1)
    assert.include(joined, "<vibest-message>\n<message>\n")
  }),
  { hooked: ["pi", "grok"] },
)

test(
  "a never-started child keeps the task bootstrap and the later handoff does not repeat it",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    const repo = yield* makeRepository
    yield* runtime.seedAgent("test/coord")
    const input = yield* runInput(repo, "pi")
    yield* (yield* IssueStore.Service).create(input.projectId, { title: "Ship the waiting plan" }, { type: "user" })
    yield* (yield* Admission.Service).configure([{ max: 1 }])

    const { sessionId: id } = yield* sessions.run({
      ...input,
      prompt: "waiting-task-marker",
      issue: "I-1",
      files: [{ name: "plan.md", content: new TextEncoder().encode("# plan\n") }],
    })

    yield* until(sessionStore.waitQueue(id), (ids) => ids.length === 1)
    yield* readyCandidates

    const before = {
      opens: (yield* runtime.callsTo("open")).length,
      sends: (yield* runtime.callsTo("send")).length,
    }

    yield* sessions.handoff(id, { harness: "grok" }, { type: "user" })
    yield* (yield* Admission.Service).configure(undefined)
    yield* until(sessionStore.getSession(id), (row) => row !== undefined && (row.process?.placedAt ?? null) !== null)
    const open = yield* sessionStore.openExecution(id)
    yield* writeEnd(id, "grok", { text: "done", ...(open !== undefined && { executionId: open }) })
    yield* runtime.endExecution(id)
    yield* sessions.check(id)
    yield* settled
    yield* until(
      Effect.gen(function* () {
        return modelText(
          (yield* runtime.callsTo("open")).slice(before.opens),
          (yield* runtime.callsTo("send")).slice(before.sends),
        )
      }),
      (inputs) => inputs.some((text) => text.includes("handed over to you")),
    )

    const inputs = modelText(
      (yield* runtime.callsTo("open")).slice(before.opens),
      (yield* runtime.callsTo("send")).slice(before.sends),
    )

    const handoff = inputs.find((text) => text.includes("handed over to you"))!
    const boot = inputs.find((text) => text.includes("## Session facts"))!

    const joined = inputs.join("\n\n")
    assert.strictEqual(inputs.filter((text) => text.includes("## Session facts")).length, 1)
    assert.strictEqual(times(joined, "waiting-task-marker"), 1)
    assert.strictEqual(times(joined, "files/plan.md"), 1)
    assert.include(boot, "waiting-task-marker")
    assert.notInclude(handoff, "## Session facts")
    assert.notInclude(handoff, "waiting-task-marker")
    assert.notInclude(handoff, "First task")
    assert.include(handoff, "not the user speaking now")
    assert.include(handoff, "Ship the waiting plan")
  }),
  { hooked: ["pi", "grok"] },
)

test(
  "a failed Grok open is not a resume, so the retry still brings the instructions",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    const repo = yield* makeRepository
    yield* runtime.seedAgent("test/coord")
    const { sessionId: id } = yield* sessions.run(yield* runInput(repo, "pi"))
    yield* until(sessionStore.getSession(id), (row) => row !== undefined && (row.process?.placedAt ?? null) !== null)
    yield* sessions.check(id)
    yield* settled
    yield* runtime.endExecution(id)
    const open = yield* sessionStore.openExecution(id)
    yield* writeEnd(id, "pi", { reply: "done", ...(open !== undefined && { executionId: open }) })
    yield* sessions.check(id)
    yield* settled

    const held = yield* runtime.hold("open")
    const handing = yield* Effect.forkChild(sessions.handoff(id, { harness: "grok" }, { type: "user" }))
    yield* held.reached
    yield* held.release("failed")
    assert.isTrue(Exit.isFailure(yield* Fiber.await(handing)))
    yield* readyCandidates
    yield* TestClock.adjust("1 second")

    const before = {
      opens: (yield* runtime.callsTo("open")).length,
      sends: (yield* runtime.callsTo("send")).length,
    }

    yield* sessions.handoff(id, { harness: "grok" }, { type: "user" })

    const inputs = yield* until(
      Effect.gen(function* () {
        return modelText(
          (yield* runtime.callsTo("open")).slice(before.opens),
          (yield* runtime.callsTo("send")).slice(before.sends),
        )
      }),
      (rows) => rows.some((text) => text.includes("handed over to you") || text.includes("handed back to you")),
    )

    const input = inputs.find((text) => text.includes("handed over to you") || text.includes("handed back to you"))!
    assert.include(input, "handed over to you")
    assert.notInclude(input, "handed back to you")
    assert.include(input, "## Session facts")
  }),
  { hooked: ["pi", "grok"] },
)

test(
  "a stopped child handed to Grok gets the instructions intact before two waiting messages",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    const repo = yield* makeRepository
    yield* runtime.seedAgent("test/coord")
    const base = yield* runInput(repo, "pi")
    const parent = base.parentSessionId
    const { sessionId: id } = yield* sessions.run(base)
    yield* until(sessionStore.getSession(id), (row) => row !== undefined && (row.process?.placedAt ?? null) !== null)
    yield* sessions.check(id)
    yield* settled
    yield* runtime.endExecution(id)
    const open = yield* sessionStore.openExecution(id)
    yield* writeEnd(id, "pi", { reply: "done", ...(open !== undefined && { executionId: open }) })
    yield* sessions.check(id)
    yield* settled
    yield* runtime.updateAgent(id, (agent) => ({ ...agent, alive: false }))
    yield* sessions.check(id)
    yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
    yield* (yield* Admission.Service).configure([{ max: 1 }])
    yield* inboxStore.insertSend(id, "waiting-one", { type: "session", sessionId: parent })
    yield* inboxStore.insertSend(id, "waiting-two", { type: "session", sessionId: parent })
    yield* readyCandidates

    const before = {
      opens: (yield* runtime.callsTo("open")).length,
      sends: (yield* runtime.callsTo("send")).length,
    }

    yield* TestClock.adjust("1 second")
    yield* sessions.handoff(id, { harness: "grok" }, { type: "user" })
    yield* (yield* Admission.Service).configure(undefined)
    yield* until(sessionStore.getSession(id), (row) => row !== undefined && (row.process?.placedAt ?? null) !== null)

    const first = modelText(
      (yield* runtime.callsTo("open")).slice(before.opens),
      (yield* runtime.callsTo("send")).slice(before.sends),
    ).find((text) => text.includes("handed over to you") || text.includes("queued messages were written"))

    assert.isString(first)
    assert.include(first!, "## Session facts")
    assert.include(first!, "handed over to you")
    assert.notInclude(first!, "queued messages were written")
    assert.notInclude(first!, "waiting-one")
    assert.notInclude(first!, "waiting-two")

    const started = yield* sessionStore.openExecution(id)
    yield* writeEnd(id, "grok", { text: "done", ...(started !== undefined && { executionId: started }) })
    yield* runtime.endExecution(id)
    yield* sessions.check(id)
    yield* settled
    yield* until(
      Effect.gen(function* () {
        return modelText(
          (yield* runtime.callsTo("open")).slice(before.opens),
          (yield* runtime.callsTo("send")).slice(before.sends),
        ).join("\n")
      }),
      (text) => text.includes("waiting-one") && text.includes("waiting-two"),
    )
  }),
  { hooked: ["pi", "grok"] },
)
