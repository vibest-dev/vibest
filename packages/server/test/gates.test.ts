import { assert, it } from "@effect/vitest"
import { peerHeaders, sessionHeaders } from "@vibest/protocol/protocol"
import { checkProtocol, reader } from "@vibest/server/gates"
import { Effect } from "effect"
import { Headers } from "effect/http"

it.effect("only the local caller records an integration on a colliding session ID", () =>
  Effect.gen(function* () {
    const writes: string[] = []
    const store = { noteIntegration: (id: string) => Effect.sync(() => writes.push(id) > 0) }
    const sessionId = "ses_aaaaaaaaaaaa0000000000000A"
    const local = sessionHeaders({ sessionId, harness: "pi", pluginVersion: "1.2.3" })
    const peer = peerHeaders("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", { sessionId })
    assert.isUndefined(yield* checkProtocol(store, reader(Headers.fromInput({ ...local, ...peer })), "1.0.0"))
    assert.deepStrictEqual(writes, [])
    assert.isUndefined(yield* checkProtocol(store, reader(Headers.fromInput(local)), "1.0.0"))
    assert.deepStrictEqual(writes, [sessionId])
  }),
)
