import { assert, describe } from "@effect/vitest"
import { authed } from "@vibest/cli/fakes/fakes"
import { asCli, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { newUuid } from "@vibest/core/fakes/ids"
import { makeRepository } from "@vibest/core/fakes/repository"
import { peerHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { ProjectFolder } from "@vibest/schema/project-folder"
import { Effect } from "effect"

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
})
