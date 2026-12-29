import { assert, describe, it } from "@effect/vitest"
import { twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { asCli, asEntry, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { makeRepository } from "@vibest/core/fakes/repository"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Path } from "effect"

describe("fs.read and fs.find over the API", () => {
  test(
    "a project folder lists and reads its artifacts; a path outside it and an unknown project are refused",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* Layout
      const repo = yield* makeRepository
      const cli = yield* asCli(yield* client, repo)
      const { projectId } = yield* cli["server.project"]["project.add"]({ payload: { directory: repo } })
      const folder = layout.project(projectId)
      yield* fs.makeDirectory(`${folder}/artifacts`, { recursive: true })
      yield* fs.writeFileString(`${folder}/artifacts/plan.md`, "# Plan\n")

      const found = yield* cli["server.fs"]["fs.find"]({
        query: { "location[folder]": projectId, query: "artifacts/" },
      })

      assert.deepStrictEqual(found.location, { type: "folder", projectId, directory: folder })
      assert.deepStrictEqual(
        found.data.map((entry) => [entry.path, entry.type, entry.size]),
        [["artifacts/plan.md", "file", 7]],
      )

      const read = (query: Parameters<(typeof cli)["server.fs"]["fs.read"]>[0]["query"]) =>
        cli["server.fs"]["fs.read"]({ query })

      const plan = yield* read({ "location[folder]": projectId, path: "artifacts/plan.md" })
      assert.strictEqual(new TextDecoder().decode(plan), "# Plan\n")

      const readme = yield* read({ "location[project]": projectId, path: "README.md" })
      assert.strictEqual(new TextDecoder().decode(readme), "hi\n")

      const escape = yield* Effect.flip(read({ "location[folder]": projectId, path: "../../secret" }))
      assert.strictEqual(escape._tag, "Forbidden")

      const unknown = yield* Effect.flip(read({ "location[folder]": "prj_missing", path: "notes.md" }))
      assert.strictEqual(unknown._tag, "LocationNotFound")
    }),
  )

  test(
    "fs and vcs are the user's: an agent session is refused, and the user reads a stored value byte for byte",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* Layout
      const repo = yield* makeRepository
      const raw = yield* client
      const cli = yield* asCli(raw, repo)
      const { projectId } = yield* cli["server.project"]["project.add"]({ payload: { directory: repo } })
      const folder = layout.project(projectId)
      yield* fs.makeDirectory(folder, { recursive: true })
      yield* fs.writeFileString(`${folder}/.env`, "KEY=value-12345678\r\nX=1")
      yield* cli["server.secret"]["secret.set"]({ params: { secret: "api-key" }, payload: { value: "value-12345678" } })
      const query = { "location[folder]": projectId, path: ".env" }

      assert.strictEqual(
        new TextDecoder().decode(yield* cli["server.fs"]["fs.read"]({ query })),
        "KEY=value-12345678\r\nX=1",
      )

      const session = yield* asEntry(raw, repo)

      const refused = yield* Effect.all([
        Effect.flip(session["server.fs"]["fs.read"]({ query })),
        Effect.flip(session["server.fs"]["fs.find"]({ query: { "location[folder]": projectId } })),
        Effect.flip(session["server.fs"]["fs.directory.list"]({ query: {} })),
        Effect.flip(session["server.project"]["project.suggestion.list"]()),
        Effect.flip(session["server.vcs"]["vcs.diff"]({ query: { "location[project]": projectId, mode: "working" } })),
      ])

      assert.deepStrictEqual(
        refused.map((e) => e._tag),
        ["Forbidden", "Forbidden", "Forbidden", "Forbidden", "Forbidden"],
      )
    }),
  )

  test(
    "fs.directory.list and project.suggestion.list list folders, detect repositories and order suggestions by .git/logs/HEAD",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const git = yield* FakeGit
      const root = yield* tempDirectory("vibest-chooser-")
      const ownerA = path.join(root, "owner-a")
      const ownerB = path.join(root, "owner-b")
      const app = path.join(ownerA, "app")
      const sibling = path.join(ownerA, "sibling")
      const cousin = path.join(ownerB, "cousin")
      const worktree = path.join(ownerA, "wt")
      const hidden = path.join(ownerA, ".hidden")
      const external = path.join(root, "external-repo")
      const linked = path.join(ownerA, "linked")

      for (const dir of [app, `${sibling}/.git/logs`, `${cousin}/.git/logs`, worktree, hidden, `${external}/.git`])
        yield* fs.makeDirectory(dir, { recursive: true })

      yield* fs.writeFileString(path.join(ownerA, "notes.txt"), "hi\n")
      yield* fs.writeFileString(path.join(worktree, ".git"), "gitdir: /elsewhere\n")
      yield* fs.writeFileString(path.join(sibling, ".git/logs/HEAD"), "older\n")
      yield* fs.writeFileString(path.join(cousin, ".git/logs/HEAD"), "newer\n")
      yield* fs.utimes(path.join(sibling, ".git/logs/HEAD"), new Date(1_700_000_000_000), new Date(1_700_000_000_000))
      yield* fs.utimes(path.join(cousin, ".git/logs/HEAD"), new Date(1_700_000_100_000), new Date(1_700_000_100_000))
      yield* fs.symlink(external, linked)
      yield* git.repository(app)

      const cli = yield* asCli(yield* client, app)
      yield* cli["server.project"]["project.add"]({ payload: { directory: app } })

      const listed = yield* cli["server.fs"]["fs.directory.list"]({ query: { directory: ownerA } })
      assert.strictEqual(listed.directory, ownerA)
      assert.isTrue(path.isAbsolute(listed.userHome))
      assert.deepStrictEqual(listed.cursor, {})
      assert.deepStrictEqual(listed.data, [
        { name: ".hidden", repository: false },
        { name: "app", repository: false },
        { name: "linked", repository: true },
        { name: "sibling", repository: true },
        { name: "wt", repository: true },
      ])

      const missing = yield* Effect.flip(
        cli["server.fs"]["fs.directory.list"]({ query: { directory: path.join(root, "gone") } }),
      )

      assert.strictEqual(missing._tag, "DirectoryNotFound")

      const home = yield* cli["server.fs"]["fs.directory.list"]({ query: {} })
      assert.strictEqual(home.directory, home.userHome)

      const suggested = yield* cli["server.project"]["project.suggestion.list"]()
      assert.deepStrictEqual(suggested.cursor, {})
      const dirs = suggested.data.map((entry) => entry.directory)

      assert.include(dirs, cousin)
      assert.include(dirs, sibling)
      assert.isBelow(dirs.indexOf(cousin), dirs.indexOf(sibling))
      assert.notInclude(dirs, app)
      assert.notInclude(dirs, worktree)
    }),
  )

  it.effect("forwards fs.directory.list and project.suggestion.list with vibest-environment-id for the user only", () =>
    Effect.gen(function* () {
      const { a, b, entryId } = yield* twoMachines()
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* tempDirectory("vibest-remote-chooser-")
      const ownerA = path.join(root, "owner-a")
      const ownerB = path.join(root, "owner-b")
      const app = path.join(ownerA, "app")
      const sibling = path.join(ownerA, "sibling")
      const cousin = path.join(ownerB, "cousin")

      for (const dir of [app, `${sibling}/.git/logs`, `${cousin}/.git/logs`])
        yield* fs.makeDirectory(dir, { recursive: true })

      yield* fs.writeFileString(path.join(sibling, ".git/logs/HEAD"), "older\n")
      yield* fs.writeFileString(path.join(cousin, ".git/logs/HEAD"), "newer\n")
      yield* fs.utimes(path.join(sibling, ".git/logs/HEAD"), new Date(1_700_000_000_000), new Date(1_700_000_000_000))
      yield* fs.utimes(path.join(cousin, ".git/logs/HEAD"), new Date(1_700_000_100_000), new Date(1_700_000_100_000))
      yield* b.db.project.createProject(app, [])

      const asUserOnB = { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id }

      const asSessionOnB = {
        ...sessionHeaders({ sessionId: entryId, projectId: a.project }),
        [ENVIRONMENT_ID_HEADER]: b.id,
      }

      const listed = yield* withHeaders(
        a.raw["server.fs"]["fs.directory.list"]({ query: { directory: ownerA } }),
        asUserOnB,
      )

      assert.deepStrictEqual(listed.data, [
        { name: "app", repository: false },
        { name: "sibling", repository: true },
      ])

      const suggested = yield* withHeaders(a.raw["server.project"]["project.suggestion.list"](), asUserOnB)
      const dirs = suggested.data.map((entry) => entry.directory)

      assert.include(dirs, cousin)
      assert.include(dirs, sibling)
      assert.isBelow(dirs.indexOf(cousin), dirs.indexOf(sibling))

      const refused = yield* Effect.all([
        Effect.flip(
          withHeaders(a.raw["server.fs"]["fs.directory.list"]({ query: { directory: ownerA } }), asSessionOnB),
        ),
        Effect.flip(withHeaders(a.raw["server.project"]["project.suggestion.list"](), asSessionOnB)),
      ])

      assert.deepStrictEqual(
        refused.map((e) => e._tag),
        ["Forbidden", "Forbidden"],
      )
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
