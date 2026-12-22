import http from "node:http"

import { assert, describe } from "@effect/vitest"
import { asCli, asEntry, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { Claim, withVibest } from "@vibest/client/client"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { SessionStore } from "@vibest/core/session/store"
import { ProtocolRejected } from "@vibest/protocol/errors"
import { protocolMismatch } from "@vibest/protocol/protocol"
import { SessionId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { PROTOCOL } from "@vibest/schema/version"
import { Effect, Schema } from "effect"

import { VERSION } from "../src/version.ts"

describe("vibest.sock legacy and edge cases", () => {
  test(
    "Get succeeds with reply.endedAt === null after an unresolved execution",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const raw = yield* client
      const cli = yield* asCli(raw, repo)
      const spawner = yield* asEntry(raw, repo)

      const ran = yield* spawner["server.session"]["session.run"]({
        payload: { agent: "general", callerEnv: {}, harness: "pi", prompt: "do it" },
      })

      const id = SessionId.make(ran.sessionId)

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && row?.openExecution !== null,
      )
      yield* sessionStore.endExecution(id, { outcome: "lost" }, undefined)
      const got = yield* cli["server.session"]["session.get"]({ params: { sessionId: id } })
      assert.strictEqual(got.reply?.outcome, "lost")
      assert.strictEqual(got.reply?.endedAt, null)
    }),
  )

  test(
    "a vibestd of another protocol answers with its own refusal, which reaches the caller as sent",
    Effect.gen(function* () {
      const layout = yield* Layout.make(yield* tempDirectory("vibest-ping-"))

      const refusal = new ProtocolRejected({
        ...protocolMismatch(PROTOCOL, PROTOCOL + 1, "9.9.9", VERSION),
        method: "session.list",
        callerProtocol: String(PROTOCOL),
      })

      const answers = new Map<string | undefined, readonly [number, unknown]>([
        ["/api/server/ping", [200, { protocol: PROTOCOL + 1, version: "9.9.9", runtimes: [] }]],
        ["/api/session", [409, Schema.encodeSync(ProtocolRejected)(refusal)]],
      ])

      yield* Effect.acquireRelease(
        Effect.promise(
          () =>
            new Promise<http.Server>((resolve) => {
              const listening = http.createServer((req, res) => {
                const [status, body] = answers.get(req.url) ?? [404, {}]
                res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))
              })

              listening.listen(layout.socket, () => resolve(listening))
            }),
        ),
        (listening) => Effect.sync(() => listening.close()),
      )

      const refused = yield* withVibest(
        Claim.cli({}),
        (client) => client["server.session"]["session.list"]({ headers: {}, query: {} }),
        { start: false },
      ).pipe(Effect.provideService(Layout, layout), Effect.flip)

      assert.instanceOf(refused, ProtocolRejected)
      assert.strictEqual(refused.message, refusal.message)
      assert.include(refused.action, "`vibest server restart --agents` in a new terminal")
    }),
  )
})
