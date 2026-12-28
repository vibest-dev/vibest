import { assert, describe } from "@effect/vitest"
import { runInput, test } from "@vibest/cli/fakes/sessions-helpers"
import { automationSql } from "@vibest/core/automation/sql"
import { terminalOf } from "@vibest/core/database/rows"
import { projectOf } from "@vibest/core/fakes/directory"
import { AGY } from "@vibest/core/fakes/harnesses"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { QUESTION } from "@vibest/core/session/plan-review"
import { NOBODY_HERE, SessionRequests } from "@vibest/core/session/requests"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Clock, Effect } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const PLAN = "1 artifact · /artifact to review"

const root = (terminal: string) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    yield* (yield* FakeRuntime).seedAgent(terminal)

    const { sessionId } = yield* sessionStore.startRoot(
      yield* projectOf(yield* makeRepository),
      "agy",
      { runtime: RUNTIME, target: { id: terminal } },
      { agent: "coordinator" },
    )

    yield* sessionStore.patchLive(sessionId, { ready: yield* Clock.currentTimeMillis })

    return sessionId
  })

const planWaits = (terminal: string) =>
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const sessions = yield* Session.Service
    const requests = yield* SessionRequests.Service
    const id = yield* root(terminal)
    yield* herdr.updateAgent(terminal, (agent) => ({ ...agent, status: "blocked", screen: PLAN }))
    yield* sessions.check(id)
    const [form] = yield* until(requests.forms(id), (open) => open.length === 1)

    const typed = Effect.map(herdr.callsTo("send"), (calls) =>
      calls.flatMap(({ terminal: to, text, force }) =>
        to === terminal && text !== undefined ? [{ text, force }] : [],
      ),
    )

    const reads = Effect.map(
      herdr.callsTo("read"),
      (calls) => calls.filter(({ terminal: of }) => of === terminal).length,
    )

    return { id, herdr, sessions, requests, form: form!, typed, reads }
  })

describe.concurrent("a plan that waits after its turn", () => {
  test(
    "what the person writes is typed as the answer; another agent's message waits until the person has been quiet",
    Effect.gen(function* () {
      const terminal = "test/plan-answer"
      const { id, herdr, sessions, typed } = yield* planWaits(terminal)
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const other = yield* root("test/plan-other")
      yield* sessions.send(id, "mail of an agent", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: other,
      })
      yield* sessions.send(id, "go ahead")
      const [answer, ...more] = yield* until(typed, (all) => all.length > 0)
      assert.include(answer!.text, "go ahead")
      assert.notInclude(answer!.text, "mail of an agent")
      assert.isTrue(answer!.force)
      assert.isEmpty(more)

      const who = { id, harness: AGY.id }
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      yield* herdr.updateAgent(terminal, (agent) => ({ ...agent, status: "idle", screen: "" }))
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      yield* sessions.check(id)
      assert.lengthOf(yield* typed, 1)
      yield* TestClock.adjust("5 minutes")
      const [, mail] = yield* until(typed, (all) => all.length > 1)
      assert.include(mail!.text, "mail of an agent")
      assert.isUndefined(mail!.force)
    }),
  )

  test(
    "nothing is typed when the screen shows something else by then",
    Effect.gen(function* () {
      const terminal = "test/plan-dialog"
      const { id, herdr, sessions, typed, reads } = yield* planWaits(terminal)
      yield* herdr.updateAgent(terminal, (agent) => ({ ...agent, screen: "Run this command? y/n" }))
      const before = yield* reads
      yield* sessions.send(id, "go ahead")
      yield* until(reads, (now) => now > before)
      yield* until(sessions.inMemory, ({ locks }) => locks === 0)
      assert.isEmpty(yield* typed)
      assert.lengthOf(yield* (yield* InboxStore.Service).pendingInbox(id), 1)
    }),
  )

  test(
    "a client sees it as a question, and its answer is typed as the person's message",
    Effect.gen(function* () {
      const { id, requests, form, typed } = yield* planWaits("test/plan-card")
      assert.strictEqual(form.metadata.kind, "question")
      assert.strictEqual(form.fields[0]?.description, QUESTION)
      yield* requests.fill(id, form.id, { q0: "go ahead" })
      const [answer] = yield* until(typed, (all) => all.length > 0)
      assert.include(answer!.text, "go ahead")
      assert.isTrue(answer!.force)
      assert.isEmpty(yield* requests.forms(id))
    }),
  )

  test(
    "declining it takes words, which are typed; without them it stays, because only an answer closes agy's plan",
    Effect.gen(function* () {
      const { id, requests, form, typed } = yield* planWaits("test/plan-declined")

      for (const message of [undefined, " "]) {
        const refused = yield* Effect.flip(requests.cancel(id, form.id, message))
        assert.strictEqual(refused._tag, "InvalidFormAnswer")
      }

      assert.deepStrictEqual(yield* requests.forms(id), [form])
      yield* requests.cancel(id, form.id, "keep the old name")
      const [answer] = yield* until(typed, (all) => all.length > 0)
      assert.include(answer!.text, "keep the old name")
      assert.isEmpty(yield* requests.forms(id))
    }),
  )

  test(
    "a turn still open lists nothing; when it ends while the plan waits, the plan is listed",
    Effect.gen(function* () {
      const terminal = "test/plan-turn"
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const requests = yield* SessionRequests.Service
      const integration = yield* Integration.Service
      const id = yield* root(terminal)
      const who = { id, harness: AGY.id }
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      yield* herdr.updateAgent(terminal, (agent) => ({ ...agent, status: "blocked", screen: PLAN }))
      yield* sessions.check(id)
      yield* until(sessions.inMemory, ({ locks }) => locks === 0)
      assert.isEmpty(yield* requests.forms(id))
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      yield* until(requests.forms(id), (open) => open.length === 1)
    }),
  )

  test(
    "the question goes when the plan is answered in the terminal",
    Effect.gen(function* () {
      const terminal = "test/plan-terminal"
      const { id, herdr, sessions, requests, typed } = yield* planWaits(terminal)
      yield* herdr.updateAgent(terminal, (agent) => ({ ...agent, status: "working", screen: "" }))
      yield* sessions.check(id)
      assert.isEmpty(yield* requests.forms(id))
      assert.isEmpty(yield* typed)
    }),
  )
})

const RUN = "aut:auto_1:1"

describe.concurrent("a plan of a scheduled agent", () => {
  for (const order of ["while the turn is open", "after the turn ended"] as const)
    test(
      `shown ${order}, is refused once and the answering turn stays with the run`,
      Effect.gen(function* () {
        const herdr = yield* FakeRuntime
        const sessions = yield* Session.Service
        const sessionStore = yield* SessionStore.Service
        const requests = yield* SessionRequests.Service
        const integration = yield* Integration.Service
        const automations = automationSql(yield* SqlClient.SqlClient)
        yield* herdr.seedAgent("test/coord")
        const input = yield* runInput(yield* makeRepository, "agy")
        const { sessionId: id } = yield* sessions.run({ ...input, request: RUN })
        const placed = yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
        const terminal = terminalOf(placed!)!.target.id!
        const who = { id, harness: AGY.id }
        const prompt = integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
        const end = integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))

        const shown = herdr
          .updateAgent(terminal, (agent) => ({ ...agent, status: "blocked", screen: PLAN }))
          .pipe(Effect.andThen(sessions.check(id)))

        const notWaiting = Effect.gen(function* () {
          assert.notStrictEqual((yield* sessionStore.getSession(id))!.status, "blocked")
          assert.isEmpty(yield* requests.forms(id))
        })

        const refusals = Effect.map(herdr.callsTo("send"), (calls) =>
          calls.filter(({ text }) => text?.includes(NOBODY_HERE)),
        )

        yield* until(sessionStore.unattended(id), (run) => run !== undefined)

        if (order === "while the turn is open") {
          yield* shown
          yield* notWaiting
          yield* end
        } else {
          yield* end
          yield* shown
        }

        yield* until(refusals, (all) => all.length > 0)
        yield* sessions.check(id)
        yield* until(sessions.inMemory, ({ locks }) => locks === 0)
        yield* notWaiting
        assert.lengthOf(yield* refusals, 1)

        yield* prompt
        assert.strictEqual((yield* sessionStore.unattended(id))?.request, RUN)
        assert.isTrue(yield* automations.hasUnfinishedRun(input.projectId, RUN))

        yield* herdr.updateAgent(terminal, (agent) => ({ ...agent, status: "idle", screen: "" }))
        yield* end
        yield* sessions.check(id)
        assert.isFalse(yield* automations.hasUnfinishedRun(input.projectId, RUN))

        yield* sessions.send(id, "and now?")
        yield* until(sessionStore.openExecution(id), (open) => open !== undefined)
        assert.isUndefined(yield* sessionStore.unattended(id))
      }),
    )
})
