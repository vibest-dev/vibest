import { assert, describe, it } from "@effect/vitest"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { Effect, FileSystem, Path } from "effect"

import { services } from "../src/vibestd/platform.bun.ts"

describe("platform filesystem", () => {
  it.effect("removes an empty directory and leaves a directory that has a file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* tempDirectory("vibest-rmdir-")
      const empty = path.join(root, "empty")
      const full = path.join(root, "full")
      yield* fs.makeDirectory(empty)
      yield* fs.makeDirectory(full)
      yield* fs.writeFileString(path.join(full, "a.md"), "kept\n")

      const emptied = yield* fs.remove(empty).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      )

      const removed = yield* fs.remove(full).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      )

      assert.isTrue(emptied)
      assert.isFalse(yield* fs.exists(empty))
      assert.isFalse(removed)
      assert.strictEqual(yield* fs.readFileString(path.join(full, "a.md")), "kept\n")
    }).pipe(Effect.provide(services)),
  )
})
