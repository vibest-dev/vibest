import { assert, describe, it } from "@effect/vitest"
import { withHeaders, cliHeaders } from "@vibest/client/client"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { SessionNotFound } from "@vibest/schema/session"
import { until, newSessionId } from "@vibest/testkit/fakes"
import { MC, peerRow, repoStack, ssh, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect } from "effect"

describe("M10 a session reads the environments", () => {
  it.effect("a forwarded 404 preserves the generated client's bare id, message and action", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twoMachines()
      const sessionId = "ses_0123456789abABCDEFGHIJ0123"

      const original = yield* Effect.flip(b.cli(b.raw["server.session"]["session.get"]({ params: { sessionId } })))

      const error = yield* Effect.flip(
        withHeaders(a.raw["server.session"]["session.get"]({ params: { sessionId } }), {
          ...cliHeaders(),
          [ENVIRONMENT_ID_HEADER]: b.id,
        }),
      )

      assert.ok(original instanceof SessionNotFound)
      assert.ok(error instanceof SessionNotFound)
      assert.strictEqual(error.sessionId, sessionId)
      assert.strictEqual(error.message, original.message)
      assert.strictEqual(error.action, original.action)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("forwarding preserves empty acknowledgments and keeps bare log IDs without editing message text", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* twoMachines()
      const api = a.raw["server.session"]

      const { sessionId } = yield* asEntry(
        api["session.run"]({ payload: { agent: "general", environmentId: b.id, prompt: "start", callerEnv: {} } }),
      )

      const params = { sessionId }
      const text = `mb/${sessionId}`

      const onPeer = <A, E>(call: Effect.Effect<A, E>) =>
        withHeaders(call, { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id })

      assert.isUndefined(yield* onPeer(api["session.seen"]({ params, payload: { finishedTurns: 0 } })))
      yield* onPeer(api["session.send"]({ headers: {}, params, payload: { text } }))
      const page = yield* onPeer(api["experimental.session.log"]({ params, query: {} }))

      assert.isTrue(page.data.some((row) => row.type === "process.started"))

      for (const row of page.data) {
        assert.strictEqual(row.durable.aggregateId, sessionId)
        assert.include(row.data, { sessionId })
      }

      assert.include(page.data.findLast((row) => row.type === "session.inbox.enqueued")?.data, { text })
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a session on A lists the environments and reads mb's load, with the user's answer", () =>
    Effect.gen(function* () {
      const { a, b, asEntry, entryId } = yield* twoMachines()
      const list = a.raw["server.environment"]["environment.list"]({})

      const listed = yield* until(asEntry(list), (page) => page.data[0]?.status === "connected")

      assert.deepStrictEqual(yield* asEntry(list), yield* a.cli(list))
      assert.strictEqual(listed.environmentId, a.id)
      assert.deepStrictEqual(
        listed.data.map((peer) => peer.environmentId),
        [b.id],
      )
      const forwarded = yield* withHeaders(list, { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id })
      assert.strictEqual(forwarded.environmentId, b.id)
      assert.deepStrictEqual(forwarded.data, [])

      const load = yield* withHeaders(a.raw["server.environment"]["experimental.environment.load"]({}), {
        ...sessionHeaders({ sessionId: entryId }),
        [ENVIRONMENT_ID_HEADER]: b.id,
      })

      assert.isAbove(load.cpu.count, 0)
      assert.isAbove(load.memory.total, 0)
      assert.isAbove((yield* asEntry(a.raw["server.environment"]["experimental.environment.load"]({}))).memory.total, 0)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a forwarded unscoped issue stays on that environment, and a local user still reaches the next one", () =>
    Effect.gen(function* () {
      const { net, a, b } = yield* twoMachines()
      const c = yield* repoStack(net)

      net.route("c-host", c.layout.socket)
      yield* b.cli(b.raw["server.environment"]["environment.add"]({ payload: { name: MC, target: ssh("c-host") } }))

      const localId = SessionId.make(newSessionId())
      const onC = SessionId.make(newSessionId())
      const row = (id: string) => peerRow(id)

      yield* b.db.session.insertSession(row(localId), b.project)
      yield* c.db.session.insertSession(row(onC), c.project, {
        origin: { environmentId: b.id, projectId: b.project },
      })

      const project = cliHeaders(b.project)

      const issue = yield* withHeaders(
        b.raw["server.issue"]["issue.create"]({
          headers: {},
          payload: {
            title: "Ship it",
            sessions: [
              { environmentId: b.id, sessionId: localId },
              { environmentId: c.id, sessionId: onC },
            ],
          },
        }),
        project,
      )

      const here = yield* withHeaders(
        b.raw["server.session"]["session.list"]({ headers: {}, query: { issueId: issue.issueId } }),
        project,
      )

      assert.sameDeepMembers(
        here.data.map(({ environmentId, sessionId }) => ({ environmentId, sessionId })),
        [...issue.sessions],
      )

      yield* Effect.forEach(net.routes.get("c-host")!.pipes, (pipe) => pipe.hold, { discard: true })

      const forwarded = { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id }

      const listed = yield* withHeaders(
        a.raw["server.session"]["session.list"]({ headers: {}, query: { issueId: issue.issueId } }),
        forwarded,
      )

      const got = yield* withHeaders(
        a.raw["server.issue"]["issue.get"]({ headers: {}, params: { issueId: issue.issueId } }),
        forwarded,
      )

      for (const rows of [listed.data, got.sessions])
        assert.deepStrictEqual(
          rows.map(({ environmentId, sessionId }) => ({ environmentId, sessionId })),
          [{ environmentId: b.id, sessionId: localId }],
        )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
