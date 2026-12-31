import { assert, describe } from "@effect/vitest"
import { rootOfProject, sessionWorktree, test } from "@vibest/cli/fakes/sessions-helpers"
import { AttentionStore } from "@vibest/core/attention/store"
import { AutomationService } from "@vibest/core/automation/service"
import { projectOf } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { PULLING_PI } from "@vibest/core/fakes/harnesses"
import { settled, until, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Identity } from "@vibest/core/identity"
import { Inbox } from "@vibest/core/inbox"
import { IssueStore } from "@vibest/core/issue/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { SessionId } from "@vibest/schema/id"
import { Effect, FileSystem } from "effect"

const USER = { type: "user" } as const

const sessionIdFromOutput = (output: string | undefined): SessionId => {
  const match = /Ran agent session (ses_\w+)/.exec(output ?? "")
  assert.isNotNull(match, `expected session id in ${output}`)

  return SessionId.make(match![1]!)
}

const finishExecution = (id: SessionId, reply: string) =>
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service

    yield* until(sessionStore.executionTaken(id), Boolean)
    const executionId = (yield* sessionStore.openExecution(id))!
    yield* herdr.endExecution(id)
    yield* writeEnd(id, PULLING_PI.id, { reply, executionId })
    yield* sessions.check(id)
    yield* settled
  })

describe("archiving the previous session on new automation runs", () => {
  test(
    "archives the round before once the new session starts, naming refs/vibest/<id> in lastOutput when unsaved files existed, and handles stopped sessions",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const automations = yield* AutomationService.Service
      const sessions = yield* Session.Service
      const identity = yield* Identity.Service
      const herdr = yield* FakeRuntime
      const fakeGit = yield* FakeGit
      const fs = yield* FileSystem.FileSystem

      yield* herdr.seedAgent("test/coord")
      const creatorId = yield* rootOfProject(repo)

      const created = yield* automations.create({
        name: "Fresh check",
        projectId,
        actor: { type: "session", environmentId: identity.id, sessionId: creatorId },
        trigger: { type: "every", every: "10 days" },
        action: { type: "prompt", prompt: "run fresh check" },
        target: { type: "run", agent: "general", session: "new" },
      })

      const round1 = yield* automations.runNow(created.automationId)
      const ses1 = sessionIdFromOutput(round1.lastOutput)
      yield* finishExecution(ses1, "round 1 done")

      const worktree1 = yield* sessionWorktree(ses1)
      yield* fakeGit.checkout(worktree1, { state: { branch: "", pushed: false, saved: false, why: "unsaved files" } })

      const round2 = yield* automations.runNow(created.automationId)
      const ses2 = sessionIdFromOutput(round2.lastOutput)
      assert.notStrictEqual(ses2, ses1)
      assert.strictEqual((yield* sessions.get(ses1)).state, "archived")
      assert.include(round2.lastOutput ?? "", `refs/vibest/${ses1}`)
      assert.isFalse(yield* fs.exists(worktree1))

      yield* finishExecution(ses2, "round 2 done")
      yield* sessions.stop(ses2, USER)
      assert.strictEqual((yield* sessions.get(ses2)).state, "stopped")

      const round3 = yield* automations.runNow(created.automationId)
      const ses3 = sessionIdFromOutput(round3.lastOutput)
      assert.notStrictEqual(ses3, ses2)
      assert.strictEqual((yield* sessions.get(ses2)).state, "archived")
      assert.strictEqual(round3.lastOutput, `Ran agent session ${ses3}`)
      yield* until((yield* SessionStore.Service).executionTaken(ses3), Boolean)
      assert.strictEqual((yield* sessions.get(ses3)).state, "running")
    }),
    { harnesses: [PULLING_PI] },
  )

  test(
    "leaves the round before alone for good when working, touched by another session, or linked to an open Attention item or open issue",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const automations = yield* AutomationService.Service
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const inbox = yield* Inbox.Service
      const attention = yield* AttentionStore.Service
      const issues = yield* IssueStore.Service
      const identity = yield* Identity.Service
      const herdr = yield* FakeRuntime

      yield* herdr.seedAgent("test/coord")
      const creatorId = yield* rootOfProject(repo)
      const actor = { type: "session", environmentId: identity.id, sessionId: creatorId } as const

      const created = yield* automations.create({
        name: "Guarded check",
        projectId,
        actor,
        trigger: { type: "every", every: "10 days" },
        action: { type: "prompt", prompt: "run guarded check" },
        target: { type: "run", agent: "general", session: "new" },
      })

      const round1 = yield* automations.runNow(created.automationId)
      const ses1 = sessionIdFromOutput(round1.lastOutput)
      yield* until(sessionStore.executionTaken(ses1), Boolean)

      const round2 = yield* automations.runNow(created.automationId)
      const ses2 = sessionIdFromOutput(round2.lastOutput)
      assert.strictEqual((yield* sessions.get(ses1)).state, "running")
      yield* finishExecution(ses1, "round 1 finished late")

      yield* finishExecution(ses2, "round 2 done")
      yield* sessions.send(ses2, "please double check", actor)
      const taken = yield* inbox.take(ses2, undefined)
      assert.isDefined(taken)
      yield* sessionStore.acceptClaim(ses2, taken!.messageIds)
      yield* finishExecution(ses2, "checked")

      const round3 = yield* automations.runNow(created.automationId)
      const ses3 = sessionIdFromOutput(round3.lastOutput)
      assert.strictEqual((yield* sessions.get(ses1)).state, "open")
      assert.strictEqual((yield* sessions.get(ses2)).state, "open")

      yield* finishExecution(ses3, "round 3 done")
      yield* attention.open(projectId, ses3, { summary: "need decision" }, actor)

      const round4 = yield* automations.runNow(created.automationId)
      const ses4 = sessionIdFromOutput(round4.lastOutput)
      assert.strictEqual((yield* sessions.get(ses3)).state, "open")

      yield* finishExecution(ses4, "round 4 done")
      yield* issues.create(
        projectId,
        { title: "Track finding", status: "in_progress", sessions: [{ environmentId: identity.id, sessionId: ses4 }] },
        USER,
      )

      const round5 = yield* automations.runNow(created.automationId)
      const ses5 = sessionIdFromOutput(round5.lastOutput)
      assert.strictEqual((yield* sessions.get(ses4)).state, "open")

      yield* finishExecution(ses5, "round 5 done")
      yield* issues.create(
        projectId,
        { title: "Already done", status: "done", sessions: [{ environmentId: identity.id, sessionId: ses5 }] },
        USER,
      )

      yield* automations.runNow(created.automationId)
      assert.strictEqual((yield* sessions.get(ses5)).state, "archived")
      assert.strictEqual((yield* sessions.get(ses1)).state, "open")
      assert.strictEqual((yield* sessions.get(ses2)).state, "open")
      assert.strictEqual((yield* sessions.get(ses3)).state, "open")
      assert.strictEqual((yield* sessions.get(ses4)).state, "open")
    }),
    { harnesses: [PULLING_PI] },
  )
})
