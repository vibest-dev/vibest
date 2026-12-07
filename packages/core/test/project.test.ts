import { assert, describe, it } from "@effect/vitest"
import { Project, type ProjectScope } from "@vibest/core/project"
import { RepositoryUrl } from "@vibest/core/project/repository-url"
import { Layout } from "@vibest/schema/layout"
import * as Platform from "@vibest/testkit/bun"
import { tempDirectory } from "@vibest/testkit/directory"
import { FakeGit } from "@vibest/testkit/fake-git"
import { Effect, FileSystem, Layer, Path } from "effect"

const scope: ProjectScope = { id: "0f5a8b2c-1d3e-4f60-8a7b-9c0d1e2f3a4b" }

const sshHosts = Layer.succeed(RepositoryUrl.Service, {
  hostName: (alias) => Effect.succeed(alias === "work" ? "Git.Internal.Example" : alias),
})

const withProjectInTempHome = <A, E>(
  program: Effect.Effect<A, E, Project.Service | Layout | FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const home = yield* tempDirectory("vibest-project-")
    const layout = Layer.succeed(Layout, yield* Layout.make(home))

    return yield* program.pipe(
      Effect.provide(
        Project.layer.pipe(Layer.provideMerge(layout), Layer.provide(FakeGit.layers), Layer.provide(sshHosts)),
      ),
    )
  })

describe("Project", () => {
  it.effect("info names the folder and its subfolders; search reads their text files and skips a .sh", () =>
    withProjectInTempHome(
      Effect.gen(function* () {
        const project = yield* Project.Service
        const layout = yield* Layout
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = layout.project(scope.id)

        const write = (rel: string, content: string) =>
          Effect.gen(function* () {
            yield* fs.makeDirectory(path.dirname(path.join(dir, rel)), { recursive: true })
            yield* fs.writeFileString(path.join(dir, rel), content)
          })

        yield* write("memory/b/deep.md", "---\ndescription: deep doc\n---\nNeedle here")
        yield* write("memory/a.txt", "first line\nno match")
        yield* write("artifacts/w1-notes.md", "needle in artifacts")
        yield* write("memory/skip.sh", "needle")

        assert.deepStrictEqual(yield* project.search(scope, { query: "NEEDLE" }), [
          "memory/b/deep.md:4: Needle here",
          "artifacts/w1-notes.md:1: needle in artifacts",
        ])
        assert.deepStrictEqual(yield* project.search(scope, { query: "needle", kind: "memory" }), [
          "memory/b/deep.md:4: Needle here",
        ])
        assert.deepStrictEqual(yield* project.info(scope), {
          directory: dir,
          preferences: path.join(dir, "preferences.md"),
          notes: path.join(dir, "notes.md"),
          memory: path.join(dir, "memory"),
          artifacts: layout.artifacts(scope.id),
          problem: null,
        })
        assert.deepStrictEqual(
          yield* project.repositories("/missing/unmounted/dir", [
            { path: "/missing/unmounted/dir", remote: "work:team/app.git" },
            { path: "/missing/unmounted/local", remote: null },
          ]),
          [
            { path: "/missing/unmounted/dir", identity: "git.internal.example/team/app" },
            { path: "/missing/unmounted/local", identity: null },
          ],
        )
      }),
    ).pipe(Effect.provide(Platform.services)),
  )
})
