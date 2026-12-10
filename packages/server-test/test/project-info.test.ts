import { assert, describe } from "@effect/vitest"
import { peerHeaders } from "@vibest/protocol/protocol"
import { randomId } from "@vibest/schema/id"
import { ProjectFolder } from "@vibest/schema/project-folder"
import { authed, makeRepository } from "@vibest/testkit/fakes"
import { asCli, client, failureTag, test } from "@vibest/testkit/rpc-helpers"
import { Effect } from "effect"

describe("project info from the machine that owns the project", () => {
  test(
    "a remote vibestd reads the project folder when it names the project, and is refused when it does not",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const cli = yield* asCli(yield* client, repo)
      const { projectId } = yield* cli["server.project"]["project.add"]({ payload: { directory: repo } })
      const remoteId = randomId()
      const named = authed(yield* client, peerHeaders(remoteId, { projectId }))

      yield* named["server.remote"]["remote.hello"]({ payload: { machineId: remoteId, name: "b", callsMe: "a" } })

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
