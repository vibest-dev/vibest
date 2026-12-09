import { assert, describe, it } from "@effect/vitest"
import { Database } from "@vibest/core/database/database"
import { migrateProjectMemory } from "@vibest/core/project/memory-folder"
import { Projectors } from "@vibest/core/reactor"
import { Layout } from "@vibest/schema/layout"
import { memorySqlite, services } from "@vibest/testkit/bun"
import { tempDirectory } from "@vibest/testkit/fakes"
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect"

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

const keptBeside = (dir: string, prefix: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const names = yield* fs.readDirectory(dir)

    return names.find((name) => name.startsWith(prefix))
  })

const refused = (code: "EPERM" | "ENOTSUP") => {
  const tag = code === "EPERM" ? "PermissionDenied" : "Unknown"

  return PlatformError.systemError({
    _tag: tag,
    module: "FileSystem",
    method: "link",
    syscall: "link",
    cause: { code },
  })
}

const denied = (method: string) => {
  const tag = "PermissionDenied"

  return PlatformError.systemError({
    _tag: tag,
    module: "FileSystem",
    method,
    syscall: method,
  })
}

describe("memory folder", () => {
  it.effect("opening the database moves each project's memories/ into memory/", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const layout = yield* Layout.make(yield* tempDirectory("vibest-memory-open-"))
      yield* write(layout.project("prj_a"), "memories/a.md", "kept\n")

      yield* Effect.scoped(Layer.build(Database.layer)).pipe(Effect.provideService(Layout, layout))

      assert.strictEqual(yield* fs.readFileString(path.join(layout.project("prj_a"), "memory/a.md")), "kept\n")
      yield* gone(path.join(layout.project("prj_a"), "memories"))
    }).pipe(Effect.provide(Layer.merge(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)), services))),
  )

  it.effect("renames memories/ when memory/ is absent, including a nested file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-rename-"), "prj")
      yield* write(projectDir, "memories/nested/a.md", "kept\n")

      yield* migrateProjectMemory(fs, projectDir)

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/nested/a.md")), "kept\n")
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(services)),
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
      assert.isUndefined(yield* keptBeside(path.join(projectDir, "memory"), "same.from-memories-"))
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(services)),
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
    }).pipe(Effect.provide(services)),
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
    }).pipe(Effect.provide(services)),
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
    }).pipe(Effect.provide(services)),
  )

  it.effect("a file written after an empty listing is not deleted", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-rmdir-"), "prj")
      const memories = path.join(projectDir, "memories")
      const sneak = path.join(memories, "sneak.md")
      yield* fs.makeDirectory(path.join(projectDir, "memory"), { recursive: true })
      yield* fs.makeDirectory(memories, { recursive: true })

      let reads = 0

      const racing: FileSystem.FileSystem = {
        ...fs,
        readDirectory: (dir, options) => {
          if (dir !== memories || options?.recursive === true) return fs.readDirectory(dir, options)

          reads += 1

          const listed = fs.readDirectory(dir, options)

          return reads === 2 ? listed.pipe(Effect.tap(() => fs.writeFileString(sneak, "sneak\n"))) : listed
        },
      }

      yield* migrateProjectMemory(racing, projectDir)

      assert.strictEqual(yield* fs.readFileString(sneak), "sneak\n")
      assert.isTrue(yield* fs.exists(memories))
    }).pipe(Effect.provide(services)),
  )

  it.effect("a file created at the destination before the link is not overwritten", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-link-"), "prj")
      const dest = path.join(projectDir, "memory/note.md")
      yield* write(projectDir, "memories/note.md", "older\n")
      yield* fs.makeDirectory(path.join(projectDir, "memory"), { recursive: true })

      const racing: FileSystem.FileSystem = {
        ...fs,
        link: (from, to) =>
          to === dest ? fs.writeFileString(dest, "raced\n").pipe(Effect.andThen(fs.link(from, to))) : fs.link(from, to),
      }

      yield* migrateProjectMemory(racing, projectDir)

      assert.strictEqual(yield* fs.readFileString(dest), "raced\n")
      const kept = yield* keptBeside(path.join(projectDir, "memory"), "note.from-memories-")
      assert.ok(kept)
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory", kept!)), "older\n")
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(services)),
  )

  it.effect("an append that lands during the identical-file check is kept", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-append-"), "prj")
      const src = path.join(projectDir, "memories/same.md")
      yield* write(projectDir, "memories/same.md", "same bytes\n")
      yield* write(projectDir, "memory/same.md", "same bytes\n")

      let reads = 0

      const racing: FileSystem.FileSystem = {
        ...fs,
        readFile: (file) => {
          if (file !== src) return fs.readFile(file)

          reads += 1

          return reads === 2
            ? fs.writeFileString(src, "same bytes\nplus\n").pipe(Effect.andThen(fs.readFile(file)))
            : fs.readFile(file)
        },
      }

      yield* migrateProjectMemory(racing, projectDir)

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/same.md")), "same bytes\n")
      const kept = yield* keptBeside(path.join(projectDir, "memory"), "same.from-memories-")
      assert.ok(kept)
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory", kept!)), "same bytes\nplus\n")
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(services)),
  )

  it.effect("a directory in memories/ whose path in memory/ is a file is kept beside it, once", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-dirfile-"), "prj")
      yield* write(projectDir, "memory/x", "a file\n")
      yield* write(projectDir, "memories/x/a.md", "inside\n")

      yield* migrateProjectMemory(fs, projectDir)
      yield* migrateProjectMemory(fs, projectDir)

      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/x")), "a file\n")
      const names = yield* fs.readDirectory(path.join(projectDir, "memory"))
      const kept = names.filter((name) => name.startsWith("x.from-memories-"))
      assert.strictEqual(kept.length, 1)
      assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory", kept[0]!, "a.md")), "inside\n")
      yield* gone(path.join(projectDir, "memories"))
    }).pipe(Effect.provide(services)),
  )

  it.effect("a file system without hard links renames the file into memory/", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path

      for (const code of ["EPERM", "ENOTSUP"] as const) {
        const projectDir = path.join(yield* tempDirectory("vibest-memory-nolink-"), "prj")
        yield* write(projectDir, "memories/note.md", "older\n")
        yield* fs.makeDirectory(path.join(projectDir, "memory"), { recursive: true })

        let links = 0

        const refusing: FileSystem.FileSystem = {
          ...fs,
          link: () => {
            links += 1

            return Effect.fail(refused(code))
          },
        }

        yield* migrateProjectMemory(refusing, projectDir)
        yield* migrateProjectMemory(refusing, projectDir)

        assert.strictEqual(yield* fs.readFileString(path.join(projectDir, "memory/note.md")), "older\n")
        yield* gone(path.join(projectDir, "memories"))
        assert.strictEqual(links, 1)
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect("a file that can neither be linked nor renamed is left in place after one attempt", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const projectDir = path.join(yield* tempDirectory("vibest-memory-stuck-"), "prj")
      const src = path.join(projectDir, "memories/note.md")
      yield* write(projectDir, "memories/note.md", "older\n")
      yield* fs.makeDirectory(path.join(projectDir, "memory"), { recursive: true })

      let links = 0
      let renames = 0

      const refusing: FileSystem.FileSystem = {
        ...fs,
        link: () => {
          links += 1

          return Effect.fail(refused("EPERM"))
        },
        rename: (from, to) => {
          if (from === src) {
            renames += 1

            return Effect.fail(denied("rename"))
          }

          return fs.rename(from, to)
        },
      }

      yield* migrateProjectMemory(refusing, projectDir)

      assert.strictEqual(yield* fs.readFileString(src), "older\n")
      assert.isFalse(yield* fs.exists(path.join(projectDir, "memory/note.md")))
      assert.strictEqual(links, 1)
      assert.strictEqual(renames, 1)
    }).pipe(Effect.provide(services)),
  )
})
