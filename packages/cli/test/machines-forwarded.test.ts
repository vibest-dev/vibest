import { assert, describe, it } from "@effect/vitest"
import { REMOTE_BY_USER } from "@vibest/protocol/protocol"
import { randomId } from "@vibest/schema/id"
import { A_ENTRY, failureTag, repoStack } from "@vibest/testkit/machines-fakes"
import { Effect } from "effect"

import * as Platform from "#platform"

const peerB = repoStack()

describe("a session forwarded from another machine gets B's rules for a session", () => {
  it.effect(
    "a forwarded session is not a session of B's: no MCP server of its agent is known here, as it is for any session",
    () =>
      Effect.gen(function* () {
        const b = yield* peerB
        const a = randomId()
        const session = yield* b.as(a, b.project)
        const user = yield* b.as(a, b.project, REMOTE_BY_USER)
        const connect = b.raw["server.mcp"]["mcp.connect"]({ params: { server: "notes" } })
        const refused = yield* Effect.flip(session(connect))
        assert.strictEqual(refused._tag, "Forbidden")
        assert.include(refused.message, `session ${A_ENTRY} runs on another machine`)
        assert.notStrictEqual(failureTag(yield* Effect.exit(user(connect))), "Forbidden")
        assert.deepStrictEqual((yield* session(b.raw["server.mcp"]["mcp.list"]())).data, [])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a forwarded session creates no automation on B and changes none it did not create; the user does", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = randomId()
      const user = yield* b.as(a, b.project, REMOTE_BY_USER)
      const session = yield* b.as(a, b.project)
      const elsewhere = yield* b.as(a, "aproj")

      const create = b.raw["server.automation"]["automation.create"]({
        headers: {},
        payload: {
          name: "nightly",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", code: "return null;" },
        },
      })

      const created = yield* user(create)
      const refused = yield* Effect.flip(session(create))
      assert.include(refused.message, `session ${A_ENTRY} runs on another machine`)
      const pause = b.raw["server.automation"]["automation.pause"]({ params: { automationId: created.id } })
      assert.strictEqual(failureTag(yield* Effect.exit(elsewhere(pause))), "Forbidden")
      assert.strictEqual((yield* user(pause)).id, created.id)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a forwarded session opens no attention item on B, where a reply could not reach it; the user does", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = randomId()
      const open = b.raw["server.attention"]["attention.open"]({ headers: {}, payload: { summary: "pick a or b" } })
      const refused = yield* Effect.flip((yield* b.as(a, b.project))(open))
      assert.include(refused.message, `session ${A_ENTRY} runs on another machine`)
      assert.isNull((yield* (yield* b.as(a, b.project, REMOTE_BY_USER))(open)).sessionId)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
