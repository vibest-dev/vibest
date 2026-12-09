import { assert, describe } from "@effect/vitest"
import { REMOTE_BY_USER, remoteHeaders } from "@vibest/protocol/protocol"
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
      const { projectId } = yield* cli["server.project"]["project.open"]({ payload: { directory: repo } })
      const remoteId = randomId()
      const named = authed(yield* client, remoteHeaders(remoteId, projectId, REMOTE_BY_USER))

      yield* named["server.remote"]["remote.hello"]({ payload: { id: remoteId, name: "b", callsMe: "a" } })

      const info = yield* named["server.project"]["project.info"]({ headers: {} })

      assert.strictEqual(info.notes, `${info.directory}/${ProjectFolder.notes}`)
      assert.strictEqual(info.preferences, `${info.directory}/${ProjectFolder.preferences}`)
      assert.strictEqual(info.memory, `${info.directory}/${ProjectFolder.memory}`)
      assert.strictEqual(info.artifacts, `${info.directory}/${ProjectFolder.artifacts}`)

      const unnamed = authed(yield* client, remoteHeaders(remoteId, undefined, REMOTE_BY_USER))
      const refused = yield* Effect.exit(unnamed["server.project"]["project.info"]({ headers: {} }))

      assert.strictEqual(failureTag(refused), "Forbidden")
    }),
  )
})
