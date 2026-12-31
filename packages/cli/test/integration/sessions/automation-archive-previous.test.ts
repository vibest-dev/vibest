import { assert, describe } from "@effect/vitest"
import { sessionWorktree, test } from "@vibest/cli/fakes/sessions-helpers"
import { AttentionStore } from "@vibest/core/attention/store"
import { AutomationService } from "@vibest/core/automation/service"
import { projectOf, tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { CLAUDE } from "@vibest/core/fakes/harnesses"
import { settled, until, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Harnesses } from "@vibest/core/harness/registry"
import { Identity } from "@vibest/core/identity"
import { IssueStore } from "@vibest/core/issue/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { claudeReader } from "@vibest/plugin-harnesses/claude-transcript"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { SessionId } from "@vibest/schema/id"
import { Effect, FileSystem, Path } from "effect"

const USER = { type: "user" } as const

const sessionIdFromOutput = (output: string | undefined): SessionId => {
  const match = /Ran agent session (ses_\w+)/.exec(output ?? "")
  assert.isNotNull(match, `expected session id in ${output}`)

  return SessionId.make(match![1]!)
}

const jsonl = (records: ReadonlyArray<unknown>) => `${records.map((record) => JSON.stringify(record)).join("\n")}\n`

const cleanClaudeTranscript = (prompt: string, reply: string) =>
  jsonl([
    {
      type: "user",
      uuid: "u1",
      parentUuid: null,
      isSidechain: false,
      message: { role: "user", content: prompt },
      timestamp: "2026-12-31T10:00:00.000Z",
    },
    {
      type: "assistant",
      uuid: "a1",
      parentUuid: "u1",
      isSidechain: false,
      message: {
        id: "m1",
        content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } }],
      },
      timestamp: "2026-12-31T10:00:01.000Z",
    },
    {
      type: "user",
      uuid: "r1",
      parentUuid: "a1",
      isSidechain: false,
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      timestamp: "2026-12-31T10:00:02.000Z",
    },
    {
      type: "assistant",
      uuid: "a2",
      parentUuid: "r1",
      isSidechain: false,
      message: { id: "m2", content: [{ type: "text", text: reply }] },
      timestamp: "2026-12-31T10:00:03.000Z",
    },
  ])

const inTurnSteeredClaudeTranscript = (prompt: string, typedInTurn: string, reply: string) =>
  jsonl([
    {
      type: "user",
      uuid: "u1",
      parentUuid: null,
      isSidechain: false,
      message: { role: "user", content: prompt },
      timestamp: "2026-12-31T10:00:00.000Z",
    },
    {
      type: "assistant",
      uuid: "a1",
      parentUuid: "u1",
      isSidechain: false,
      message: {
        id: "m1",
        content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } }],
      },
      timestamp: "2026-12-31T10:00:01.000Z",
    },
    {
      type: "user",
      uuid: "r1",
      parentUuid: "a1",
      isSidechain: false,
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      timestamp: "2026-12-31T10:00:02.000Z",
    },
    {
      type: "attachment",
      uuid: "q1",
      parentUuid: "r1",
      isSidechain: false,
      attachment: { type: "queued_command", prompt: typedInTurn, commandMode: "prompt" },
      timestamp: "2026-12-31T10:00:03.000Z",
    },
    {
      type: "assistant",
      uuid: "a2",
      parentUuid: "q1",
      isSidechain: false,
      message: { id: "m2", content: [{ type: "text", text: reply }] },
      timestamp: "2026-12-31T10:00:04.000Z",
    },
  ])

const setupClaude = Effect.gen(function* () {
  const repo = yield* makeRepository
  const projectId = yield* projectOf(repo)
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const harnesses = yield* Harnesses.Service
  const sessionStore = yield* SessionStore.Service
  const herdr = yield* FakeRuntime
  const transcripts = yield* tempDirectory("vibest-claude-transcripts-")

  yield* harnesses.transform((editor) =>
    editor.update(CLAUDE.id, (definition) => {
      definition.transcript = {
        ...claudeReader(fs),
        file: ({ harnessSessionId }) => Effect.succeed(path.join(transcripts, `${harnessSessionId}.jsonl`)),
      }
    }),
  )

  yield* herdr.seedAgent("test/coord")

  const creatorId = (yield* sessionStore.startRoot(
    projectId,
    CLAUDE.id,
    { runtime: RUNTIME, target: { id: "test/coord" } },
    { agent: "coordinator", directory: repo },
  )).sessionId

  const writeTranscript = (conversationId: string, content: string) =>
    fs.writeFileString(path.join(transcripts, `${conversationId}.jsonl`), content)

  const finishRound = (id: SessionId, reply: string, content?: string) =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      yield* until(sessionStore.executionTaken(id), Boolean)
      const executionId = (yield* sessionStore.openExecution(id))!
      const conversationId = `conv-${id}`
      yield* sessionStore.noteConversation(id, conversationId)

      if (content !== undefined) yield* writeTranscript(conversationId, content)
      yield* herdr.endExecution(id)
      yield* writeEnd(id, CLAUDE.id, { type: "execution.end", reply, executionId })
      yield* sessions.check(id)
      yield* settled
    })

  return { repo, projectId, creatorId, fs, writeTranscript, finishRound }
})

describe("archiving the previous session on new automation runs", () => {
  test(
    "archives the round before once the new session starts, naming refs/vibest/<id> in lastOutput when unsaved files existed, and handles stopped sessions",
    Effect.gen(function* () {
      const { projectId, creatorId, fs, finishRound } = yield* setupClaude
      const automations = yield* AutomationService.Service
      const sessions = yield* Session.Service
      const identity = yield* Identity.Service
      const fakeGit = yield* FakeGit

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
      yield* finishRound(ses1, "round 1 done", cleanClaudeTranscript("run fresh check", "round 1 done"))

      const worktree1 = yield* sessionWorktree(ses1)
      yield* fakeGit.checkout(worktree1, { state: { branch: "", pushed: false, saved: false, why: "unsaved files" } })

      const round2 = yield* automations.runNow(created.automationId)
      const ses2 = sessionIdFromOutput(round2.lastOutput)
      assert.notStrictEqual(ses2, ses1)
      assert.strictEqual((yield* sessions.get(ses1)).state, "archived")
      assert.include(round2.lastOutput ?? "", `refs/vibest/${ses1}`)
      assert.isFalse(yield* fs.exists(worktree1))

      yield* finishRound(ses2, "round 2 done", cleanClaudeTranscript("run fresh check", "round 2 done"))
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
    { harnesses: [CLAUDE] },
  )

  test(
    "keeps a round when a person typed inside the running Claude turn (no separate execution) or when its conversation cannot be read",
    Effect.gen(function* () {
      const { projectId, creatorId, finishRound } = yield* setupClaude
      const automations = yield* AutomationService.Service
      const sessions = yield* Session.Service
      const identity = yield* Identity.Service

      const created = yield* automations.create({
        name: "In-turn typed check",
        projectId,
        actor: { type: "session", environmentId: identity.id, sessionId: creatorId },
        trigger: { type: "every", every: "10 days" },
        action: { type: "prompt", prompt: "run check" },
        target: { type: "run", agent: "general", session: "new" },
      })

      const round1 = yield* automations.runNow(created.automationId)
      const ses1 = sessionIdFromOutput(round1.lastOutput)
      yield* finishRound(
        ses1,
        "both answered",
        inTurnSteeredClaudeTranscript("run check", "wait, also check auth", "both answered"),
      )

      const round2 = yield* automations.runNow(created.automationId)
      const ses2 = sessionIdFromOutput(round2.lastOutput)
      assert.strictEqual((yield* sessions.get(ses1)).state, "open")

      yield* finishRound(ses2, "round 2 done")

      const round3 = yield* automations.runNow(created.automationId)
      const ses3 = sessionIdFromOutput(round3.lastOutput)
      assert.strictEqual((yield* sessions.get(ses1)).state, "open")
      assert.strictEqual((yield* sessions.get(ses2)).state, "open")

      yield* finishRound(ses3, "round 3 done", `${cleanClaudeTranscript("run check", "round 3 done")}not valid json\n`)

      yield* automations.runNow(created.automationId)
      assert.strictEqual((yield* sessions.get(ses3)).state, "open")
      assert.strictEqual((yield* sessions.get(ses2)).state, "open")
      assert.strictEqual((yield* sessions.get(ses1)).state, "open")
    }),
    { harnesses: [CLAUDE] },
  )

  test(
    "leaves the round before alone for good when working, touched by another session, or linked to an open Attention item or open issue",
    Effect.gen(function* () {
      const { projectId, creatorId, finishRound } = yield* setupClaude
      const automations = yield* AutomationService.Service
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const attention = yield* AttentionStore.Service
      const issues = yield* IssueStore.Service
      const identity = yield* Identity.Service
      const herdr = yield* FakeRuntime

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
      yield* finishRound(ses1, "round 1 finished late", cleanClaudeTranscript("run guarded check", "late"))

      yield* finishRound(ses2, "round 2 done", cleanClaudeTranscript("run guarded check", "round 2 done"))
      yield* sessions.send(ses2, "please double check", actor)
      yield* until(sessionStore.openExecution(ses2), (id) => id !== undefined && id > 1)
      const exec2 = (yield* sessionStore.openExecution(ses2))!
      yield* sessionStore.acceptExecution(ses2, exec2)
      yield* herdr.endExecution(ses2)
      yield* writeEnd(ses2, CLAUDE.id, { type: "execution.end", reply: "checked", executionId: exec2 })
      yield* sessions.check(ses2)
      yield* settled

      const round3 = yield* automations.runNow(created.automationId)
      const ses3 = sessionIdFromOutput(round3.lastOutput)
      assert.strictEqual((yield* sessions.get(ses1)).state, "open")
      assert.strictEqual((yield* sessions.get(ses2)).state, "open")

      yield* finishRound(ses3, "round 3 done", cleanClaudeTranscript("run guarded check", "round 3 done"))
      yield* attention.open(projectId, ses3, { summary: "need decision" }, actor)

      const round4 = yield* automations.runNow(created.automationId)
      const ses4 = sessionIdFromOutput(round4.lastOutput)
      assert.strictEqual((yield* sessions.get(ses3)).state, "open")

      yield* finishRound(ses4, "round 4 done", cleanClaudeTranscript("run guarded check", "round 4 done"))
      yield* issues.create(
        projectId,
        { title: "Track finding", status: "in_progress", sessions: [{ environmentId: identity.id, sessionId: ses4 }] },
        USER,
      )

      const round5 = yield* automations.runNow(created.automationId)
      const ses5 = sessionIdFromOutput(round5.lastOutput)
      assert.strictEqual((yield* sessions.get(ses4)).state, "open")

      yield* finishRound(ses5, "round 5 done", cleanClaudeTranscript("run guarded check", "round 5 done"))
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
    { harnesses: [CLAUDE] },
  )
})
