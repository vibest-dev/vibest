import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asCli, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { cliHeaders } from "@vibest/client/client"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { newUuid } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { SessionStore } from "@vibest/core/session/store"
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

  test(
    "project.list reads stored repositories without calling git, and refreshes when opened, located, or started",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const fakeGit = yield* FakeGit
      const sessionStore = yield* SessionStore.Service

      const single = yield* makeRepository
      yield* fakeGit.update(single, { origin: "https://github.com/example/before.git" })

      const work = yield* fs.realPath(yield* tempDirectory("vibest-stored-multi-"))
      const web = path.join(work, "web")
      const api = path.join(work, "api")
      yield* fs.makeDirectory(web)
      yield* fs.makeDirectory(api)
      yield* fakeGit.repository(web, { origin: "https://github.com/example/web.git" })
      yield* fakeGit.repository(api, { origin: "https://github.com/example/api.git" })

      const projects = authed(yield* client, cliHeaders())["server.project"]
      const addedSingle = yield* projects["project.add"]({ payload: { directory: single } })
      const addedMulti = yield* projects["project.add"]({ payload: { directory: work } })

      let gitCalls = 0
      const { inspect, mainCheckout, topLevel, insideWorkTree, isMainCheckout, originUrl, remoteUrl } = fakeGit.git

      Object.assign(fakeGit.git, {
        inspect: (dir: string) => {
          gitCalls++

          return inspect(dir)
        },
        mainCheckout: (dir: string) => {
          gitCalls++

          return mainCheckout(dir)
        },
        topLevel: (dir: string) => {
          gitCalls++

          return topLevel(dir)
        },
        insideWorkTree: (dir: string) => {
          gitCalls++

          return insideWorkTree(dir)
        },
        isMainCheckout: (dir: string) => {
          gitCalls++

          return isMainCheckout(dir)
        },
        originUrl: (dir: string) => {
          gitCalls++

          return originUrl(dir)
        },
        remoteUrl: (dir: string, order?: "ranked" | "project") => {
          gitCalls++

          return remoteUrl(dir, order)
        },
      })

      const listed = (yield* projects["project.list"]({ query: {} })).data
      assert.strictEqual(gitCalls, 0)
      assert.deepStrictEqual(listed.find((entry) => entry.projectId === addedSingle.projectId)?.repositories, [
        { path: single, identity: "github.com/example/before" },
      ])
      assert.deepStrictEqual(listed.find((entry) => entry.projectId === addedMulti.projectId)?.repositories, [
        { path: api, identity: "github.com/example/api" },
        { path: web, identity: "github.com/example/web" },
      ])

      const singleIdentity = Effect.map(
        projects["project.list"]({ query: {} }),
        (page) => page.data.find((entry) => entry.projectId === addedSingle.projectId)?.repositories[0]?.identity,
      )

      yield* fakeGit.update(single, { origin: "https://github.com/example/after-open.git" })
      assert.strictEqual(yield* singleIdentity, "github.com/example/before")
      assert.strictEqual(gitCalls, 0)

      const reopened = yield* projects["project.add"]({ payload: { directory: single } })
      assert.deepStrictEqual(reopened.repositories, [{ path: single, identity: "github.com/example/after-open" }])
      gitCalls = 0
      assert.strictEqual(yield* singleIdentity, "github.com/example/after-open")
      assert.strictEqual(gitCalls, 0)

      yield* fakeGit.update(single, { origin: "https://github.com/example/after-locate.git" })
      const located = yield* projects["project.locate"]({ query: { directory: single } })
      assert.deepStrictEqual(located.repositories, [{ path: single, identity: "github.com/example/after-locate" }])
      gitCalls = 0
      assert.strictEqual(yield* singleIdentity, "github.com/example/after-locate")
      assert.strictEqual(gitCalls, 0)

      yield* fakeGit.update(single, { origin: "https://github.com/example/after-start.git" })
      yield* sessionStore.startRoot(
        addedSingle.projectId,
        "pi",
        { runtime: "herdr", target: { id: "test/refresh" } },
        { agent: "coordinator", projectDirectory: single },
      )
      assert.strictEqual(
        yield* until(singleIdentity, (identity) => identity === "github.com/example/after-start"),
        "github.com/example/after-start",
      )

      yield* fakeGit.repository(single)
      const cleared = yield* projects["project.add"]({ payload: { directory: single } })
      assert.deepStrictEqual(cleared.repositories, [{ path: single, identity: null }])
      gitCalls = 0
      assert.isNull(yield* singleIdentity)
      assert.strictEqual(gitCalls, 0)
    }),
  )
})
