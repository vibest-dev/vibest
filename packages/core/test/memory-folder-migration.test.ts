import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { migrateProjectMemory } from "@vibest/core/project/memory-folder"
import { tempDirectory } from "@vibest/testkit/fakes"
import { Effect, FileSystem, Path } from "effect"

const write = (root: string, rel: string, content: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const file = path.join(root, rel)
    yield* fs.makeDirectory(path.dirname(file), { recursive: true })
    yield* fs.writeFileString(file, content)
  })

const gone = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem

    assert.isFalse(yield* fs.exists(dir))
  })

describe("memory folder", () => {
  it.effect("renames memories/ when memory/ is absent, including a nested file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-rename-"), "prj")
      yield* write(projectDir, "memories/nested/a.md", "kept\n")

      yield* migrateProjectMemory(fs, projectDir)

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/nested/a.md")), "kept\n")
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("moves disjoint files into memory/ and drops an identical file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-fold-"), "prj")
      yield* write(projectDir, "memories/only-old.md", "from memories\n")
      yield* write(projectDir, "memory/only-new.md", "already there\n")
      yield* write(projectDir, "memories/same.md", "same bytes\n")
      yield* write(projectDir, "memory/same.md", "same bytes\n")

      yield* migrateProjectMemory(fs, projectDir)

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/only-old.md")), "from memories\n")
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/only-new.md")), "already there\n")
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/same.md")), "same bytes\n")
      assert.isFalse(yield* fs.exists(path.join(projectDir, "memory/same.from-memories-")))
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("keeps a differing file beside the existing one and names where it came from", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-differ-"), "prj")
      yield* write(projectDir, "memory/note.md", "current\n")
      yield* write(projectDir, "memories/note.md", "older\n")
      yield* write(projectDir, "memories/nested/deep.md", "nested older\n")
      yield* write(projectDir, "memory/nested/deep.md", "nested current\n")

      yield* migrateProjectMemory(fs, projectDir)

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/note.md")), "current\n")
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/nested/deep.md")), "nested current\n")
      const names = yield* fs.readDirectory(path.join(projectDir, "memory"), { recursive: true })
      const kept = names.filter((name) => name.includes(".from-memories-"))
      assert.strictEqual(kept.length, 2)
      const note = kept.find((name) => name.startsWith("note.from-memories-") && name.endsWith(".md"))
      const deep = kept.find((name) => name.includes("deep.from-memories-") && name.endsWith(".md"))
      assert.ok(note)
      assert.ok(deep)
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory", note!)), "older\n")
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory", deep!)), "nested older\n")
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("does nothing when memories/ is absent", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-noop-"), "prj")
      yield* write(projectDir, "memory/kept.md", "kept\n")

      yield* migrateProjectMemory(fs, projectDir)
      yield* migrateProjectMemory(fs, projectDir)

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/kept.md")), "kept\n")
      assert.isFalse(yield* fs.exists(path.join(projectDir, "memories")))
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("two concurrent runs leave one memory/ and the files", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-race-"), "prj")
      yield* write(projectDir, "memories/a.md", "a\n")
      yield* write(projectDir, "memories/nested/b.md", "b\n")
      yield* write(projectDir, "memory/c.md", "c\n")

      yield* Effect.all([migrateProjectMemory(fs, projectDir), migrateProjectMemory(fs, projectDir)], {
        concurrency: "unbounded",
      })

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/a.md")), "a\n")
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/nested/b.md")), "b\n")
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/c.md")), "c\n")
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(BunServices.layer)),
  )
})
