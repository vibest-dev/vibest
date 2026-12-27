import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asCli, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { newUuid } from "@vibest/core/fakes/ids"
import { makeRepository } from "@vibest/core/fakes/repository"
import { peerHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { ProjectFolder } from "@vibest/schema/project-folder"
import { Effect, FileSystem, Path } from "effect"

describe("project info from the environment that owns the project", () => {
  test(
    "a remote vibestd reads the project folder when it names the project, and is refused when it does not",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const cli = yield* asCli(yield* client, repo)
      const { projectId } = yield* cli["server.project"]["project.add"]({ payload: { directory: repo } })
      const remoteId = Environment.Id.make(newUuid())
      const named = authed(yield* client, peerHeaders(remoteId, { projectId }))

      yield* named["server.remote"]["remote.hello"]({
        payload: { environmentId: remoteId, name: "b", callsMe: Environment.Name.make("a") },
      })

      const info = yield* named["server.project"]["project.current"]({ headers: {} })

      assert.strictEqual(info.notes, `${info.directory}/${ProjectFolder.notes}`)
      assert.strictEqual(info.preferences, `${info.directory}/${ProjectFolder.preferences}`)
      assert.strictEqual(info.memory, `${info.directory}/${ProjectFolder.memory}`)
      assert.strictEqual(info.artifacts, `${info.directory}/${ProjectFolder.artifacts}`)

      const unnamed = authed(yield* client, peerHeaders(remoteId))
      const refused = yield* Effect.exit(unnamed["server.project"]["project.current"]({ headers: {} }))

      assert.strictEqual(failureTag(refused), "Forbidden")
    }),
  )

  test(
    "locate and add on a child repository of a multi-folder project return the same repositories as project.list",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const git = yield* FakeGit
      const work = yield* fs.realPath(yield* tempDirectory("vibest-multi-"))
      const web = path.join(work, "web")
      const api = path.join(work, "api")
      yield* fs.makeDirectory(web)
      yield* fs.makeDirectory(api)
      yield* git.repository(web, { origin: "https://github.com/example/web.git" })
      yield* git.repository(api, { origin: "https://github.com/example/api.git" })

      const projects = (yield* asCli(yield* client, work))["server.project"]
      const addedWork = yield* projects["project.add"]({ payload: { directory: work } })

      const listed = (yield* projects["project.list"]({ query: {} })).data.find(
        (entry) => entry.projectId === addedWork.projectId,
      )

      assert.isDefined(listed)
      assert.deepStrictEqual(listed!.repositories, [
        { path: api, identity: "github.com/example/api" },
        { path: web, identity: "github.com/example/web" },
      ])

      const locatedWeb = yield* projects["project.locate"]({ query: { directory: web } })
      assert.deepStrictEqual(locatedWeb, listed)

      const addedWeb = yield* projects["project.add"]({ payload: { directory: web } })
      assert.deepStrictEqual(addedWeb, listed)
    }),
  )
})
