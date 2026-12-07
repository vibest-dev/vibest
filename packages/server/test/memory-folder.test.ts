import { assert, describe } from "@effect/vitest"
import { Layout } from "@vibest/schema/layout"
import { makeRepository } from "@vibest/testkit/fakes"
import { asCli, client, test } from "@vibest/testkit/rpc-helpers"
import { Effect, FileSystem, Path } from "effect"

describe("memory folder conflict", () => {
  test(
    "two projects, one in conflict: vibestd is up and the other project starts a session",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout
      const conflictedRepo = yield* makeRepository
      const healthyRepo = yield* makeRepository
      const raw = yield* client
      const conflicted = asCli(raw, conflictedRepo)
      const opened = yield* conflicted["server.project"]["project.open"]({ payload: {} })
      const folder = layout.project(opened.projectId)
      yield* fs.makeDirectory(path.join(folder, "memories"), { recursive: true })
      yield* fs.makeDirectory(path.join(folder, "memory"), { recursive: true })
      yield* fs.writeFileString(path.join(folder, "memories", "old.md"), "old\n")
      yield* fs.writeFileString(path.join(folder, "memory", "new.md"), "new\n")

      const info = yield* conflicted["server.project"]["project.info"]({ query: { directory: conflictedRepo } })
      assert.strictEqual(
        info.problem,
        `${folder} has both memories/ and memory/. Move the files from memories/ into memory/, then remove memories/.`,
      )

      const started = yield* asCli(raw, healthyRepo)["server.session"]["session.claim"]({
        payload: { agent: "coordinator", harness: "pi", fresh: false, terminal: { id: "test/healthy" } },
      })

      assert.ok(started.sessionId.startsWith("ses_"))

      const refused = yield* Effect.flip(
        conflicted["server.session"]["session.claim"]({
          payload: { agent: "coordinator", harness: "pi", fresh: true, terminal: { id: "test/conflicted" } },
        }),
      )

      assert.strictEqual(refused._tag, "LaunchFailed")
      assert.strictEqual(refused.message, info.problem)
      assert.strictEqual(yield* fs.readFileString(path.join(folder, "memories", "old.md")), "old\n")
      assert.strictEqual(yield* fs.readFileString(path.join(folder, "memory", "new.md")), "new\n")
    }),
  )
})
