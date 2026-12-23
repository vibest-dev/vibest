import { assert, describe, it } from "@effect/vitest"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { layer } from "@vibest/cli/vibestd/search-index.bun"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { SearchIndex } from "@vibest/core/search/search-index"
import { Layout } from "@vibest/schema/layout"
import { Effect, Exit, FileSystem, Layer } from "effect"

const indexIn = (layout: Layout["Service"]) => Effect.provide(layer.pipe(Layer.provide(Layer.succeed(Layout, layout))))

describe("S96 the search index of vibestd", () => {
  it.live(
    "a worker reads a conversation from the harness's record and finds a text in its private file, which keeps nothing of a conversation that is gone",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const layout = yield* Layout.make(yield* tempDirectory("vibest-home-"))
        const userHome = yield* tempDirectory("vibest-user-")
        const folder = `${userHome}/.claude/projects/-work`
        yield* fs.makeDirectory(folder, { recursive: true })
        yield* fs.writeFileString(
          `${folder}/c1.jsonl`,
          `${JSON.stringify({
            uuid: "u1",
            parentUuid: null,
            type: "user",
            timestamp: "2026-12-23T10:00:00.000Z",
            message: { content: "It says ENOSPC" },
          })}\n`,
        )

        const current = {
          sessionId: "ses_a",
          conversation: { harness: "claude", userHome, directory: "/work", harnessSessionId: "c1" },
        }

        const stored = Effect.map(
          Effect.forEach([layout.searchDatabase, `${layout.searchDatabase}-wal`], (file) => fs.readFileString(file)),
          (files) => files.join(""),
        )

        yield* Effect.gen(function* () {
          const index = yield* SearchIndex.Service
          assert.strictEqual(yield* index.read(current), 0)
          assert.isUndefined(yield* index.read(current, { since: 0, executions: [], handed: [] }))

          assert.deepStrictEqual(yield* index.newest("enospc", 50), [
            {
              sessionId: "ses_a",
              messageId: "c1:0",
              saidBy: "user",
              saidAt: Date.parse("2026-12-23T10:00:00.000Z"),
              text: "It says ENOSPC",
            },
          ])
          assert.deepStrictEqual(yield* index.copies([current]), ["same"])
          assert.deepStrictEqual(yield* index.known(["ses_a"]), ["ses_a"])
          assert.include(yield* stored, "ENOSPC")

          yield* fs.remove(`${folder}/c1.jsonl`)
          assert.deepStrictEqual(yield* index.copies([current]), ["gone"])
          assert.isUndefined(yield* index.read(current))
          assert.notInclude(yield* stored, "ENOSPC")
        }).pipe(indexIn(layout))

        assert.strictEqual((yield* fs.stat(layout.searchDatabase)).mode & 0o777, 0o600)
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live("a worker that cannot open its file answers with a failure", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* Layout.make(yield* tempDirectory("vibest-home-"))
      yield* fs.makeDirectory(layout.searchDatabase)

      const newest = yield* Effect.exit(
        Effect.flatMap(SearchIndex.Service, (index) => index.newest("enospc", 50)),
      ).pipe(indexIn(layout))

      assert.isTrue(Exit.isFailure(newest))
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
