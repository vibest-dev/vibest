import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { Projectors } from "@vibest/core/reactor"
import { Layout } from "@vibest/schema/layout"
import { ProjectEvent } from "@vibest/schema/project-event"
import { memorySqlite } from "@vibest/testkit/bun"
import { tempDirectory } from "@vibest/testkit/fakes"
import { Effect, FileSystem, Layer, Path } from "effect"

const UUID_FOLDER = "0b3f6a6e-8a52-4c1d-9b1e-2f6c1a7d9e10"
const SHA_FOLDER = "3f786850e387550fdab836ed7e6dc881de23001b"
const UUID_PROJECT = "prj_0000000000011e2f6c1a7d9e10"
const SHA_PROJECT = "prj_0000000000026dc881de23001b"
const FOLDER_FILES = ["preferences.md", "notes.md", "memory/a.md", "artifacts/b.md"]

const seedFolder = (layout: Layout["Service"], name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    for (const entry of FOLDER_FILES) {
      const file = path.join(layout.project(name), entry)
      yield* fs.makeDirectory(path.dirname(file), { recursive: true })
      yield* fs.writeFileString(file, entry)
    }
  })

const openDatabase = (layout: Layout["Service"]) =>
  Effect.scoped(Layer.build(Database.layer)).pipe(Effect.provideService(Layout, layout))

describe("project folders", () => {
  it.effect(
    "an open moves a folder named by an old project id to its prj_ id and leaves a symlink at the old name",
    () =>
      Effect.gen(function* () {
        const bus = yield* Bus.Service
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const layout = yield* Layout.make(yield* tempDirectory("vibest-project-folder-"))
        yield* openDatabase(layout)
        yield* bus.transaction(
          Effect.gen(function* () {
            yield* bus.publish(ProjectEvent.Created, { projectId: UUID_PROJECT, directory: "/p", repositories: [] })
            yield* bus.publish(ProjectEvent.Created, { projectId: SHA_PROJECT, directory: "/q", repositories: [] })
          }),
        )
        yield* seedFolder(layout, UUID_FOLDER)
        yield* seedFolder(layout, SHA_FOLDER)

        yield* openDatabase(layout)
        const moved = [UUID_PROJECT, SHA_PROJECT, SHA_FOLDER, UUID_FOLDER].sort()
        assert.deepStrictEqual((yield* fs.readDirectory(layout.projects)).sort(), moved)
        assert.strictEqual(yield* fs.readLink(layout.project(UUID_FOLDER)), UUID_PROJECT)
        assert.strictEqual(yield* fs.readLink(layout.project(SHA_FOLDER)), SHA_PROJECT)
        yield* fs.writeFileString(path.join(layout.project(UUID_FOLDER), "notes.md"), "through the old path")
        assert.strictEqual(
          yield* fs.readFileString(path.join(layout.project(UUID_PROJECT), "notes.md")),
          "through the old path",
        )
        yield* fs.writeFileString(path.join(layout.project(UUID_PROJECT), "notes.md"), "notes.md")

        yield* openDatabase(layout)
        assert.deepStrictEqual((yield* fs.readDirectory(layout.projects)).sort(), moved)

        for (const id of [UUID_PROJECT, SHA_PROJECT])
          for (const entry of FOLDER_FILES)
            assert.strictEqual(yield* fs.readFileString(path.join(layout.project(id), entry)), entry)
      }).pipe(
        Effect.provide(
          Layer.merge(Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite))), BunServices.layer),
        ),
      ),
  )
})
