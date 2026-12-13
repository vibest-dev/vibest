import { assert, describe, it } from "@effect/vitest"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { IssueStore } from "@vibest/core/issue/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { Session } from "@vibest/schema/session"
import { memorySqlite } from "@vibest/testkit/bun"
import { session } from "@vibest/testkit/unit-helpers"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { projectOf } from "../../core/fakes/directory.ts"

const WORKER = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const ELSEWHERE = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
const USER = { type: "user" } as const

const memory = () =>
  IssueStore.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(ProjectStore.layer, SessionStore.layer)),
    Layer.provideMerge(Database.layer),
    Layer.provide(Projectors.layer),
    Layer.provideMerge(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provideMerge(memorySqlite),
  )

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

describe("IssueStore", () => {
  it.effect("numbers issues per project, resolves I-n, n and id prefixes, merges links and refuses bad artifacts", () =>
    Effect.gen(function* () {
      const issues = yield* IssueStore.Service
      const sessions = yield* SessionStore.Service
      const project = yield* projectOf("/r")
      const other = yield* projectOf("/elsewhere")
      yield* sessions.insertSession(session(WORKER), project)
      yield* sessions.insertSession(session(ELSEWHERE), other)

      const first = yield* issues.create(project, { title: "  plan  ", artifacts: ["artifacts/plan.md"] }, USER)

      const second = yield* issues.create(
        project,
        { title: "build", status: "backlog", sessions: [WORKER.slice(0, 18)] },
        USER,
      )

      const away = yield* issues.create(other, { title: "away" }, USER)

      assert.deepStrictEqual(
        [first.number, first.title, first.status, second.number, away.number],
        [1, "plan", "todo", 2, 1],
      )
      assert.deepStrictEqual(second.sessions, [WORKER])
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
        (yield* Effect.flip(issues.create(project, { title: "x", sessions: [ELSEWHERE] }, USER)))._tag,
        "InvalidIssue",
      )

      const moved = yield* issues.update(
        project,
        "I-1",
        {
          status: "in_progress",
          addSessions: [WORKER, WORKER],
          addArtifacts: ["https://example.com/pr/1", "artifacts/plan.md"],
          removeArtifacts: ["artifacts/plan.md"],
        },
        { type: "session", sessionId: WORKER },
      )

      assert.deepStrictEqual(
        [moved.status, moved.sessions, moved.artifacts],
        ["in_progress", [WORKER], ["https://example.com/pr/1"]],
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
