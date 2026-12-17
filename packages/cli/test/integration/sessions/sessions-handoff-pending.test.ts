import { assert } from "@effect/vitest"
import { readyCandidates, runInput, test } from "@vibest/cli/fakes/sessions-helpers"
import { exitedAt } from "@vibest/core/database/rows"
import { Admission } from "@vibest/core/dispatch/admission"
import { settled, until, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { InboxStore } from "@vibest/core/inbox/store"
import { IssueStore } from "@vibest/core/issue/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Environment } from "@vibest/schema/environment"
import { Effect, Exit, Fiber } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const modelText = (
  opens: ReadonlyArray<{ readonly argv: ReadonlyArray<string> }>,
  sent: ReadonlyArray<{ readonly text?: string }>,
) => [
  ...opens.map((call) => call.argv.at(-1) ?? ""),
  ...sent.flatMap((call) => (call.text === undefined ? [] : [call.text])),
]

const times = (text: string, part: string) => text.split(part).length - 1

for (const request of ["handoff:next", "HaNdOfF:next", "handoff:0"]) {
  test(
    `a remote run with retry token ${request} waits for admission and starts once`,
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const admission = yield* Admission.Service
      const runtime = yield* FakeRuntime
      yield* runtime.seedAgent("test/coord")
      const { parentSessionId, ...base } = yield* runInput(yield* makeRepository)

      const origin = {
        environmentId: Environment.Id.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
        projectId: base.projectId,
        sessionId: parentSessionId,
      }

      const input = { ...base, origin, request }
      yield* admission.configure([{ max: 1 }])
      const { sessionId: id } = yield* sessions.run(input)
      assert.strictEqual((yield* sessions.get(id)).state, "queued")
      assert.deepStrictEqual(
        (yield* sessions.list({ ids: [id] })).map((row) => row.state),
        ["queued"],
      )
      assert.strictEqual((yield* sessions.run(input)).sessionId, id)
      yield* admission.configure(undefined)
      yield* until((yield* SessionStore.Service).getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      assert.lengthOf(yield* runtime.callsTo("open"), 1)
    }),
    { hooked: ["pi"] },
  )
}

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

    assert.strictEqual(times(joined, "### Where you work"), 1)
    assert.strictEqual(times(joined, "failed-start-marker"), 1)
    assert.include(joined, "<vibest-message>\n<message>\n")
  }),
  { hooked: ["pi", "grok"] },
)

test(
  "a never-started child switches harness and launches its task once, with no handoff notice",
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

    const inputs = modelText(
      (yield* runtime.callsTo("open")).slice(before.opens),
      (yield* runtime.callsTo("send")).slice(before.sends),
    )

    const joined = inputs.join("\n\n")
    const sql = yield* SqlClient.SqlClient

    const handoffs = yield* sql<{ id: number }>`SELECT id FROM inbox WHERE recipient_session_id = ${id}
      AND sender_type = 'vibest' AND request_id = 'handoff:' || enqueued_at`

    const executions = yield* sql<{ id: number; outcome: string | null }>`SELECT id, outcome FROM execution
      WHERE session_id = ${id}`

    assert.deepStrictEqual(handoffs, [])
    assert.deepStrictEqual(
      executions.map((row) => row.outcome),
      ["completed"],
    )
    assert.strictEqual(times(joined, "waiting-task-marker"), 1)
    assert.strictEqual(times(joined, "files/plan.md"), 1)
    assert.strictEqual(times(joined, "### Where you work"), 1)
    assert.include(joined, "Ship the waiting plan")
    assert.notInclude(joined, "handed over to you")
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
    assert.include(input, "### Where you work")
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
    const stopped = yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
    yield* (yield* Admission.Service).configure([{ max: 1 }])
    yield* inboxStore.insertSend(id, "waiting-one", {
      type: "session",
      environmentId: sessionStore.environmentId,
      sessionId: parent,
    })
    yield* inboxStore.insertSend(id, "waiting-two", {
      type: "session",
      environmentId: sessionStore.environmentId,
      sessionId: parent,
    })
    yield* readyCandidates

    const before = {
      opens: (yield* runtime.callsTo("open")).length,
      sends: (yield* runtime.callsTo("send")).length,
    }

    yield* TestClock.adjust("1 second")
    yield* sessions.handoff(id, { harness: "grok" }, { type: "user" })
    yield* (yield* Admission.Service).configure(undefined)

    yield* until(
      sessionStore.getSession(id),
      (row) => row?.process?.id !== stopped?.process?.id && (row?.process?.placedAt ?? null) !== null,
    )

    const first = modelText(
      (yield* runtime.callsTo("open")).slice(before.opens),
      (yield* runtime.callsTo("send")).slice(before.sends),
    ).find((text) => text.includes("handed over to you") || text.includes("queued messages were written"))

    assert.isString(first)
    assert.include(first!, "### Where you work")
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
