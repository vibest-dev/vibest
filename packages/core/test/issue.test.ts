import { assert, describe, it } from "@effect/vitest"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { session, testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { IssueStore } from "@vibest/core/issue/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { Environment } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const WORKER = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const ELSEWHERE = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
const worker = { environmentId: testIdentity.id, sessionId: WORKER }
const elsewhere = { environmentId: testIdentity.id, sessionId: ELSEWHERE }
const USER = { type: "user" } as const

const memory = () =>
  IssueStore.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(ProjectStore.layer, SessionStore.layer)),
    Layer.provideMerge(Database.layer),
    Layer.provide(Projectors.layer),
    Layer.provideMerge(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provide(harnessesLayer()),
    Layer.provide(testIdentityLayer),
    Layer.provideMerge(memorySqlite),
  )

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

describe("IssueStore", () => {
  it.effect("removing a local issue member keeps the same session id on a peer separate", () =>
    Effect.gen(function* () {
      const issues = yield* IssueStore.Service
      const sessions = yield* SessionStore.Service
      const project = yield* projectOf("/r")
      yield* sessions.insertSession(session(WORKER), project)
      const peer = { environmentId: Environment.Id.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"), sessionId: WORKER }
      const issue = yield* issues.create(project, { title: "ship", sessions: [worker, peer] }, USER)
      assert.deepStrictEqual(issue.sessions, [worker, peer])
      assert.deepStrictEqual((yield* issues.statesOf([WORKER])).get(WORKER), [
        { session: WORKER, status: "todo", updatedAt: issue.updatedAt },
      ])
      const updated = yield* issues.update(project, issue.issueId, { removeSessions: [worker] }, USER)
      assert.deepStrictEqual(updated.sessions, [peer])
      assert.isFalse((yield* issues.statesOf([WORKER])).has(WORKER))
      assert.isUndefined(yield* equalToReplay(yield* SqlClient.SqlClient).pipe(Effect.provide(replaying())))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("numbers issues per project, resolves I-n, n and id prefixes, merges links and refuses bad artifacts", () =>
    Effect.gen(function* () {
      const issues = yield* IssueStore.Service
      const sessions = yield* SessionStore.Service
      const project = yield* projectOf("/r")
      const other = yield* projectOf("/elsewhere")
      yield* sessions.insertSession(session(WORKER), project)
      yield* sessions.insertSession(session(ELSEWHERE), other)

      const first = yield* issues.create(project, { title: "  plan  ", artifacts: ["artifacts/plan.md"] }, USER)

      const second = yield* issues.create(project, { title: "build", status: "backlog", sessions: [worker] }, USER)

      const away = yield* issues.create(other, { title: "away" }, USER)

      assert.deepStrictEqual(
        [first.number, first.title, first.status, second.number, away.number],
        [1, "plan", "todo", 2, 1],
      )
      assert.deepStrictEqual(second.sessions, [worker])
      assert.strictEqual((yield* issues.get(project, "I-2")).issueId, second.issueId)
      assert.strictEqual((yield* issues.get(project, "1")).issueId, first.issueId)
      assert.strictEqual((yield* issues.get(project, first.issueId.slice(0, 20))).issueId, first.issueId)
      assert.strictEqual((yield* Effect.flip(issues.get(project, away.issueId)))._tag, "IssueNotFound")
      assert.strictEqual((yield* Effect.flip(issues.get(project, "iss_")))._tag, "IssueNotFound")

      for (const artifact of ["/Users/me/plan.md", "artifacts/../secret", "artifacts/", "ftp://x/y", "notes.md"])
        assert.strictEqual(
          (yield* Effect.flip(issues.create(project, { title: "x", artifacts: [artifact] }, USER)))._tag,
          "InvalidIssue",
          artifact,
        )

      assert.strictEqual((yield* Effect.flip(issues.create(project, { title: " " }, USER)))._tag, "InvalidIssue")
      assert.strictEqual(
        (yield* Effect.flip(issues.create(project, { title: "x", sessions: [elsewhere] }, USER)))._tag,
        "InvalidIssue",
      )

      const moved = yield* issues.update(
        project,
        "I-1",
        {
          status: "in_progress",
          addSessions: [worker, { ...worker }],
          addArtifacts: ["https://example.com/pr/1", "artifacts/plan.md"],
          removeArtifacts: ["artifacts/plan.md"],
        },
        { type: "session", ...worker },
      )

      assert.deepStrictEqual(
        [moved.status, moved.sessions, moved.artifacts],
        ["in_progress", [worker], ["https://example.com/pr/1"]],
      )
      assert.strictEqual(
        (yield* issues.update(project, "I-1", { status: "in_progress" }, USER)).updatedAt,
        moved.updatedAt,
      )
      assert.deepStrictEqual(
        (yield* issues.list(project)).map((t) => t.number),
        [1, 2],
      )
      assert.deepStrictEqual(
        (yield* issues.list(project, "backlog")).map((t) => t.number),
        [2],
      )
      assert.isUndefined(yield* equalToReplay(yield* SqlClient.SqlClient).pipe(Effect.provide(replaying())))
    }).pipe(Effect.provide(memory())),
  )
})
