import { assert, describe } from "@effect/vitest"
import { asCli, asEntry, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { makeRepository } from "@vibest/core/fakes/repository"
import { SessionStore } from "@vibest/core/session/store"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { Layout } from "@vibest/schema/layout"
import { Effect, FileSystem } from "effect"

import { httpRequest } from "./http-fixture.ts"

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
    "a session caller reads a stored value redacted, whole and in ranges; the user's CLI reads the exact bytes",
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
      const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

      assert.strictEqual(text(yield* cli["server.fs"]["fs.read"]({ query })), "KEY=value-12345678\r\nX=1")

      const session = yield* asEntry(raw, repo)
      assert.strictEqual(text(yield* session["server.fs"]["fs.read"]({ query })), "KEY=<vibest-secret:api-key>\r\nX=1")

      const entry = yield* (yield* SessionStore.Service).lastOpenedRoot(projectId)

      const ranged = yield* httpRequest(
        layout.socket,
        "GET",
        `/api/fs/read?path=.env&location%5Bfolder%5D=${projectId}`,
        { ...sessionHeaders({ sessionId: entry!.id }), range: "bytes=4-26" },
      )

      assert.strictEqual(ranged.status, 206, ranged.body)
      assert.strictEqual(ranged.body, "<vibest-secret:api-key>")
      assert.strictEqual(ranged.headers["content-range"], "bytes 4-26/32")
    }),
  )
})
