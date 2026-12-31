import { assert, describe } from "@effect/vitest"
import { PluginHost } from "@vibest/cli/fakes/session"
import { rootOfProject, test } from "@vibest/cli/fakes/sessions-helpers"
import { AutomationService } from "@vibest/core/automation/service"
import { terminalOf } from "@vibest/core/database/rows"
import { projectOf } from "@vibest/core/fakes/directory"
import { CLAUDE, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { settled, until, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Identity } from "@vibest/core/identity"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { idleStop } from "@vibest/plugin-builtins"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { type SessionId } from "@vibest/schema/id"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

const readyOnProcess = (id: SessionId, process: number) =>
  Effect.flatMap(SessionStore.Service, (store) =>
    until(
      store.getSession(id),
      (row) => row?.process?.id === process && (row.process.readyAt ?? null) !== null && terminalOf(row) !== null,
    ),
  )

describe("lasting automation session (--agent / same)", () => {
  for (const harness of [PULLING_PI, CLAUDE] as const) {
    test(
      `wakes a session stopped for 7 days on ${harness.id}, stays unattended, and is spared from archiving by vibest.idle-stop until done`,
      Effect.gen(function* () {
        const repo = yield* makeRepository
        const projectId = yield* projectOf(repo)
        const automations = yield* AutomationService.Service
        const sessions = yield* Session.Service
        const sessionStore = yield* SessionStore.Service
        const identity = yield* Identity.Service
        const herdr = yield* FakeRuntime

        yield* herdr.seedAgent("test/coord")
        const creatorId = yield* rootOfProject(repo)

        const created = yield* automations.create({
          name: "Daily check",
          projectId,
          actor: { type: "session", environmentId: identity.id, sessionId: creatorId },
          trigger: { type: "every", every: "10 days" },
          action: { type: "prompt", prompt: "run the check" },
          target: { type: "run", agent: "general", session: "same" },
        })

        const afterRound1 = yield* automations.runNow(created.automationId)
        const childId = afterRound1.agentSessionId!
        assert.isDefined(childId)

        yield* until(sessionStore.executionTaken(childId), Boolean)
        const exec1 = (yield* sessionStore.openExecution(childId))!
        assert.strictEqual((yield* sessionStore.unattended(childId))?.request, `aut:${created.automationId}:1`)
        yield* sessionStore.noteConversation(childId, `conv-${harness.id}-${childId}`)
        yield* herdr.endExecution(childId)
        yield* writeEnd(childId, harness.id, { reply: "round 1 done", executionId: exec1 })
        yield* sessions.check(childId)
        yield* settled

        yield* (yield* PluginHost).load([{ plugin: idleStop, options: { idleMinutes: 30, archiveHours: 24 } }])
        yield* settled

        yield* TestClock.adjust("35 minutes")
        yield* untilVirtual(sessions.get(childId), (info) => info.state === "stopped", "5 minutes")

        yield* TestClock.adjust("7 days")
        yield* settled
        assert.strictEqual((yield* sessions.get(childId)).state, "stopped")

        const afterRound2 = yield* automations.runNow(created.automationId)
        assert.strictEqual(afterRound2.agentSessionId, childId)

        const woken = yield* readyOnProcess(childId, 2)
        assert.strictEqual(woken!.process!.harnessSessionId, `conv-${harness.id}-${childId}`)
        yield* until(sessionStore.openExecution(childId), (id) => id !== undefined && id > exec1)
        const exec2 = (yield* sessionStore.openExecution(childId))!
        assert.strictEqual((yield* sessionStore.unattended(childId))?.request, `aut:${created.automationId}:2`)

        yield* herdr.endExecution(childId)
        yield* writeEnd(childId, harness.id, { reply: "round 2 done", executionId: exec2 })
        yield* sessions.check(childId)
        yield* settled

        yield* automations.remove(created.automationId)
        yield* TestClock.adjust("25 hours")
        yield* untilVirtual(sessions.get(childId), (info) => info.state === "archived", "5 minutes")
      }),
      { harnesses: [harness] },
    )
  }
})
