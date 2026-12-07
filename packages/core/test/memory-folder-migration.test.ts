import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { Database } from "@vibest/core/database/database"
import { Layout } from "@vibest/schema/layout"
import { memorySqlite } from "@vibest/testkit/bun"
import { tempDirectory } from "@vibest/testkit/fakes"
import { Effect, FileSystem, Layer, Path } from "effect"

const PROJECT = "prj_000000000001aaaaaaaaaaaaaa"

const openDatabase = (layout: Layout["Service"]) =>
  Effect.scoped(Layer.build(Database.layer)).pipe(Effect.provideService(Layout, layout))

const withHome = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const layout = yield* Layout.make(yield* tempDirectory("vibest-memory-folder-"))

    return yield* program.pipe(Effect.provideService(Layout, layout))
  })

describe("memory folder", () => {
  it.effect("renames memories/ to memory/ with files intact, and a second start leaves it", () =>
    withHome(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const layout = yield* Layout
        const legacy = path.join(layout.project(PROJECT), "memories", "nested")
        yield* fs.makeDirectory(legacy, { recursive: true })
        yield* fs.writeFileString(path.join(legacy, "a.md"), "kept across the rename\n")

        yield* openDatabase(layout)
        assert.strictEqual(
          yield* fs.readFileString(path.join(layout.project(PROJECT), "memory", "nested", "a.md")),
          "kept across the rename\n",
        )
        assert.isFalse(yield* fs.exists(path.join(layout.project(PROJECT), "memories")))

        yield* openDatabase(layout)
        assert.strictEqual(
          yield* fs.readFileString(path.join(layout.project(PROJECT), "memory", "nested", "a.md")),
          "kept across the rename\n",
        )
        assert.isFalse(yield* fs.exists(path.join(layout.project(PROJECT), "memories")))
      }),
    ).pipe(Effect.provide(Layer.merge(memorySqlite, BunServices.layer))),
  )

  it.effect("refuses to start when both memories/ and memory/ exist, and deletes nothing", () =>
    withHome(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const layout = yield* Layout
        const projectDir = layout.project(PROJECT)
        yield* fs.makeDirectory(path.join(projectDir, "memories"), { recursive: true })
        yield* fs.makeDirectory(path.join(projectDir, "memory"), { recursive: true })
        yield* fs.writeFileString(path.join(projectDir, "memories", "old.md"), "old\n")
        yield* fs.writeFileString(path.join(projectDir, "memory", "new.md"), "new\n")

        const error = yield* openDatabase(layout).pipe(Effect.flip)
        assert.strictEqual(error._tag, "MemoryFolderConflict")
        assert.include(error.message, projectDir)
        assert.include(error.message, "both memories/ and memory/")
        assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memories", "old.md")), "old\n")
        assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory", "new.md")), "new\n")
      }),
    ).pipe(Effect.provide(Layer.merge(memorySqlite, BunServices.layer))),
  )

  it.effect("two concurrent renames leave one memory/ and the file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-race-"), "prj_race")
      yield* fs.makeDirectory(path.join(projectDir, "memories", "nested"), { recursive: true })
      yield* fs.writeFileString(path.join(projectDir, "memories", "nested", "a.md"), "kept\n")

      yield* Effect.all([Database.migrateMemoryFolder(fs, projectDir), Database.migrateMemoryFolder(fs, projectDir)], {
        concurrency: "unbounded",
      })

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory", "nested", "a.md")), "kept\n")
      assert.isFalse(yield* fs.exists(path.join(projectDir, "memories")))
    }).pipe(Effect.provide(BunServices.layer)),
  )
})
