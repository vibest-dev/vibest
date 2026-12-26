import { assert, describe } from "@effect/vitest"
import { test } from "@vibest/cli/fakes/sessions-helpers"
import { projectOf } from "@vibest/core/fakes/directory"
import { AGY } from "@vibest/core/fakes/harnesses"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { QUESTION } from "@vibest/core/session/plan-review"
import { SessionRequests } from "@vibest/core/session/requests"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Clock, Effect } from "effect"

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
    "what the person writes is typed as the answer; another agent's message waits for the end of the answered turn",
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
