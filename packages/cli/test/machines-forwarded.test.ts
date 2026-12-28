import { assert, describe, it } from "@effect/vitest"
import { writeCodeFile } from "@vibest/cli/fakes/fakes"
import { A_ENTRY, entryOn, failureTag, repoStack } from "@vibest/cli/fakes/machines-fakes"
import { newUuid } from "@vibest/core/fakes/ids"
import { Effect } from "effect"

import { services } from "../src/vibestd/platform.bun.ts"

const peerB = repoStack()

describe("a session forwarded from another environment gets B's rules for a session", () => {
  it.effect(
    "a forwarded session is not a session of B's: no MCP server of its agent is known here, as it is for any session",
    () =>
      Effect.gen(function* () {
        const b = yield* peerB
        const a = newUuid()
        const session = yield* b.as(a, b.project)
        const user = yield* b.as(a, b.project, "user")
        const connect = b.raw["server.mcp"]["mcp.connect"]({ params: { server: "notes" } })
        const refused = yield* Effect.flip(session(connect))
        assert.strictEqual(refused._tag, "Forbidden")
        assert.include(refused.message, `session ${A_ENTRY} runs in another environment`)
        assert.notStrictEqual(failureTag(yield* Effect.exit(user(connect))), "Forbidden")
        assert.deepStrictEqual((yield* session(b.raw["server.mcp"]["mcp.list"]())).data, [])
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a forwarded session creates no automation on B and changes none it did not create; the user does", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = newUuid()
      const user = yield* b.as(a, b.project, "user")
      const session = yield* b.as(a, b.project)
      const elsewhere = yield* b.as(a, "aproj")
      yield* b.run(writeCodeFile(b.project, undefined, "nightly.js", "return null;"))

      const create = b.raw["server.automation"]["automation.create"]({
        headers: {},
        payload: {
          name: "nightly",
          trigger: { type: "every", every: "5 minutes" },
          action: { type: "code", codeFile: "nightly.js" },
        },
      })

      const created = yield* user(create)
      const refused = yield* Effect.flip(session(create))
      assert.include(refused.message, `session ${A_ENTRY} runs in another environment`)
      const pause = b.raw["server.automation"]["automation.pause"]({ params: { automationId: created.automationId } })
      assert.strictEqual(failureTag(yield* Effect.exit(elsewhere(pause))), "Forbidden")
      assert.strictEqual((yield* user(pause)).automationId, created.automationId)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a forwarded session opens no attention item on B, where a reply could not reach it; the user does", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = newUuid()
      const open = b.raw["server.attention"]["attention.open"]({ headers: {}, payload: { summary: "pick a or b" } })
      const refused = yield* Effect.flip((yield* b.as(a, b.project))(open))
      assert.include(refused.message, `session ${A_ENTRY} runs in another environment`)
      assert.isNull((yield* (yield* b.as(a, b.project, "user"))(open)).sessionId)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("only the user acts on an item without its project, and a project that is named must be the item's", () =>
    Effect.gen(function* () {
      const b = yield* peerB
      const a = newUuid()
      const { asEntry } = yield* entryOn(b)

      const { attentionId } = yield* asEntry(
        b.raw["server.attention"]["attention.open"]({ headers: {}, payload: { summary: "a or b?" } }),
      )

      const resolve = b.raw["server.attention"]["attention.resolve"]({ headers: {}, payload: { attentionId } })
      const refused = yield* Effect.flip((yield* b.as(a, ""))(resolve))
      assert.strictEqual(refused._tag, "Forbidden")
      assert.include(refused.message, "attention.resolve acts on a project")

      const other = yield* b.db.project.createProject("/elsewhere", [])
      const mismatched = yield* Effect.flip((yield* b.as(a, other, "user"))(resolve))
      assert.strictEqual(mismatched._tag, "AttentionNotFound")

      assert.isNotNull((yield* (yield* b.as(a, "", "user"))(resolve)).data[0]?.resolvedAt)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
