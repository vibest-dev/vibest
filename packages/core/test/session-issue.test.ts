import path from "node:path"

import { assert, describe } from "@effect/vitest"
import { exitedAt } from "@vibest/core/database/rows"
import { IssueStore } from "@vibest/core/issue/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { projectOf } from "@vibest/testkit/directory"
import { FakeRuntime } from "@vibest/testkit/fake-runtime"
import { systemPromptFile, until, writeEnd } from "@vibest/testkit/observe"
import { makeRepository } from "@vibest/testkit/session"
import { spawnInput, spawnWorking, test } from "@vibest/testkit/sessions-helpers"
import { Effect, FileSystem } from "effect"
import { SqlClient } from "effect/sql"

const USER = { type: "user" } as const

const noticesTo = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const rows = yield* sql<{ content: string }>`SELECT content FROM inbox
      WHERE recipient_session_id = ${id} AND sender_type = 'vibest' ORDER BY id`.pipe(Effect.orDie)

    return rows.map((row) => row.content)
  })

describe.concurrent("vibest run --issue", () => {
  test(
    "links the new session to the issue, gives it VIBEST_ISSUE_ID and names the issue in its session facts; an unknown issue starts nothing",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const issues = yield* IssueStore.Service
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      yield* herdr.seedAgent("test/coord")
      const issue = yield* issues.create(projectId, { title: "Ship the board" }, USER)
      yield* issues.create(projectId, { title: "Other work", status: "blocked" }, USER)

      const { id } = yield* sessions.spawn({ ...(yield* spawnInput(repo)), issue: "I-1" })

      assert.deepStrictEqual((yield* issues.get(projectId, "1")).sessions, [id])
      const open = yield* until(herdr.callsTo("open"), (calls) => calls.some((c) => c.env?.VIBEST_SESSION_ID === id))
      assert.strictEqual(open.find((c) => c.env?.VIBEST_SESSION_ID === id)?.env?.VIBEST_ISSUE_ID, issue.id)
      const prompt = yield* fs.readFileString(yield* systemPromptFile(id))
      assert.include(prompt, "- Issue: I-1 (Ship the board). Keep its status current with `vibest issue update 1")
      assert.include(prompt, "  - I-2 [blocked] Other work")

      const refused = yield* Effect.flip(sessions.spawn({ ...(yield* spawnInput(repo)), issue: "I-9" }))
      assert.strictEqual(refused._tag, "NoSuchIssue")
      assert.deepStrictEqual((yield* issues.get(projectId, "1")).sessions, [id])
    }),
  )
})

const changedNotices = (id: string) =>
  Effect.map(noticesTo(id), (texts) => texts.filter((text) => text.includes("Your system prompt changed")))

const exitAfterReply = (id: string) =>
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    yield* writeEnd(
      id,
      "cursor",
      { hook_event_name: "afterAgentResponse", conversation_id: "c-1", text: "status: completed" },
      5000,
    )
    yield* herdr.endExecution(id)
    yield* sessions.check(id)
    yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
    yield* sessions.check(id)
    yield* until(sessionStore.getSession(id), (row) => (row ? exitedAt(row) : undefined) != null)
  })

const resumeWith = (id: string, text: string) =>
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const starts = (yield* herdr.callsTo("open")).length
    yield* (yield* Session.Service).send(id, text)
    yield* until(herdr.callsTo("open"), (calls) => calls.length > starts)
  })

const revisionFileOf = (id: string) =>
  Effect.map(systemPromptFile(id), (promptFile) => path.join(path.dirname(promptFile), "system-prompt.revision"))

describe.concurrent("a resumed session whose system prompt changed", () => {
  test(
    "a session started before revisions existed gets the notice on its first resume and no second one on the next resume",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { id } = yield* spawnWorking(yield* makeRepository, "cursor")
      yield* exitAfterReply(id)
      yield* fs.remove(yield* revisionFileOf(id))
      yield* resumeWith(id, "next")
      assert.lengthOf(yield* changedNotices(id), 1)
      assert.isTrue(yield* fs.exists(yield* revisionFileOf(id)))

      yield* exitAfterReply(id)
      yield* resumeWith(id, "again")
      assert.lengthOf(yield* changedNotices(id), 1)
    }),
  )

  test(
    "a harness that takes its system prompt in the prompt gets one notice naming the rewritten prompt file",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const { id, sessions } = yield* spawnWorking(yield* makeRepository, "cursor")
      yield* exitAfterReply(id)

      const promptFile = yield* systemPromptFile(id)
      const revisionFile = path.join(path.dirname(promptFile), "system-prompt.revision")
      const current = yield* fs.readFileString(revisionFile)
      yield* fs.writeFileString(revisionFile, "before the update")
      const starts = (yield* herdr.callsTo("open")).length
      yield* sessions.send(id, "next")
      yield* until(herdr.callsTo("open"), (calls) => calls.length > starts)

      const notices = (yield* noticesTo(id)).filter((text) => text.includes("Your system prompt changed"))
      assert.strictEqual(notices.length, 1)
      assert.include(notices[0]!, `Read ${promptFile} before you continue`)
      assert.strictEqual(yield* fs.readFileString(revisionFile), current)
    }),
  )
})
