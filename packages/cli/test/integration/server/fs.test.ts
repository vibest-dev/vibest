import { assert, describe } from "@effect/vitest"
import { asCli, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { cliHeaders } from "@vibest/client/client"
import { makeRepository } from "@vibest/core/fakes/repository"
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

      const get = (path: string) => httpRequest(layout.socket, "GET", path, cliHeaders())

      const read = yield* get(`/api/fs/read/artifacts/plan.md?location%5Bfolder%5D=${projectId}`)
      assert.strictEqual(read.status, 200, read.body)
      assert.strictEqual(read.body, "# Plan\n")

      const repository = yield* get(`/api/fs/read/README.md?location[project]=${projectId}`)
      assert.strictEqual(repository.body, "hi\n")

      const escape = yield* get(`/api/fs/read/..%2F..%2Fsecret?location[folder]=${projectId}`)
      assert.strictEqual(escape.status, 403, escape.body)

      const unknown = yield* get("/api/fs/read/notes.md?location[folder]=prj_missing")
      assert.strictEqual(unknown.status, 404, unknown.body)
      assert.propertyVal(JSON.parse(unknown.body), "_tag", "LocationNotFound")
    }),
  )
})
