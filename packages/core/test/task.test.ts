import { assert, describe, it } from "@effect/vitest"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { TaskStore } from "@vibest/core/task/store"
import { memorySqlite } from "@vibest/testkit/bun"
import { projectOf } from "@vibest/testkit/directory"
import { session } from "@vibest/testkit/unit-helpers"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const WORKER = "ses_ffffffffffff0aaaaaaaaaaaaa"
const ELSEWHERE = "ses_ffffffffffff0bbbbbbbbbbbbb"
const USER = { type: "user" } as const

const memory = () =>
  TaskStore.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(ProjectStore.layer, SessionStore.layer)),
    Layer.provideMerge(Database.layer),
    Layer.provide(Projectors.layer),
    Layer.provideMerge(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provideMerge(memorySqlite),
  )

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

describe("TaskStore", () => {
  it.effect("numbers tasks per project, resolves T-n, n and id prefixes, merges links and refuses bad artifacts", () =>
    Effect.gen(function* () {
      const tasks = yield* TaskStore.Service
      const sessions = yield* SessionStore.Service
      const project = yield* projectOf("/r")
      const other = yield* projectOf("/elsewhere")
      yield* sessions.insertSession(session(WORKER), project)
      yield* sessions.insertSession(session(ELSEWHERE), other)

      const first = yield* tasks.create(project, { title: "  plan  ", artifacts: ["artifacts/plan.md"] }, USER)

      const second = yield* tasks.create(
        project,
        { title: "build", status: "backlog", sessions: [WORKER.slice(0, 18)] },
        USER,
      )

      const away = yield* tasks.create(other, { title: "away" }, USER)

      assert.deepStrictEqual(
        [first.number, first.title, first.status, second.number, away.number],
        [1, "plan", "todo", 2, 1],
      )
      assert.deepStrictEqual(second.sessions, [WORKER])
      assert.strictEqual((yield* tasks.get(project, "T-2")).id, second.id)
      assert.strictEqual((yield* tasks.get(project, "1")).id, first.id)
      assert.strictEqual((yield* tasks.get(project, first.id.slice(0, 20))).id, first.id)
      assert.strictEqual((yield* Effect.flip(tasks.get(project, away.id)))._tag, "NoSuchTask")
      assert.strictEqual((yield* Effect.flip(tasks.get(project, "tsk_")))._tag, "NoSuchTask")

      for (const artifact of ["/Users/me/plan.md", "artifacts/../secret", "artifacts/", "ftp://x/y", "notes.md"])
        assert.strictEqual(
          (yield* Effect.flip(tasks.create(project, { title: "x", artifacts: [artifact] }, USER)))._tag,
          "InvalidTask",
          artifact,
        )

      assert.strictEqual((yield* Effect.flip(tasks.create(project, { title: " " }, USER)))._tag, "InvalidTask")
      assert.strictEqual(
        (yield* Effect.flip(tasks.create(project, { title: "x", sessions: [ELSEWHERE] }, USER)))._tag,
        "InvalidTask",
      )

      const moved = yield* tasks.update(
        project,
        "T-1",
        {
          status: "in_progress",
          addSessions: [WORKER, WORKER],
          addArtifacts: ["https://example.com/pr/1", "artifacts/plan.md"],
          removeArtifacts: ["artifacts/plan.md"],
        },
        { type: "agent", session: WORKER },
      )

      assert.deepStrictEqual(
        [moved.status, moved.sessions, moved.artifacts],
        ["in_progress", [WORKER], ["https://example.com/pr/1"]],
      )
      assert.strictEqual(
        (yield* tasks.update(project, "T-1", { status: "in_progress" }, USER)).updatedAt,
        moved.updatedAt,
      )
      assert.deepStrictEqual(
        (yield* tasks.list(project)).map((t) => t.number),
        [1, 2],
      )
      assert.deepStrictEqual(
        (yield* tasks.list(project, "backlog")).map((t) => t.number),
        [2],
      )
      assert.isUndefined(yield* equalToReplay(yield* SqlClient.SqlClient).pipe(Effect.provide(replaying())))
    }).pipe(Effect.provide(memory())),
  )
})
