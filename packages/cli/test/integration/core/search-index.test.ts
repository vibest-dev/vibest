import { assert, describe, it } from "@effect/vitest"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { layer } from "@vibest/cli/vibestd/search-index.bun"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { SearchIndex } from "@vibest/core/search/search-index"
import { Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Layer } from "effect"

describe("S96 the search index of vibestd", () => {
  it.live("a worker reads a conversation from the harness's record and finds a text in its private file", () =>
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

      yield* Effect.gen(function* () {
        const index = yield* SearchIndex.Service
        yield* index.read("ses_a", { harness: "claude", userHome, directory: "/work", harnessSessionId: "c1" })

        assert.deepStrictEqual(yield* index.newest("enospc", 50), [
          {
            sessionId: "ses_a",
            messageId: "c1:0",
            saidBy: "user",
            saidAt: Date.parse("2026-12-23T10:00:00.000Z"),
            text: "It says ENOSPC",
          },
        ])
        assert.deepStrictEqual(yield* index.known(["ses_a"]), ["ses_a"])
        assert.deepStrictEqual(yield* index.known([]), [])
      }).pipe(Effect.provide(layer.pipe(Layer.provide(Layer.succeed(Layout, layout)))))

      assert.strictEqual((yield* fs.stat(layout.searchDatabase)).mode & 0o777, 0o600)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
