import { assert, describe, it } from "@effect/vitest"
import { SessionNotFound } from "@vibest/schema/session"
import { until } from "@vibest/testkit/fakes"
import { MB, onB, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect } from "effect"

describe("M10 a session reads the machines", () => {
  it.effect("a forwarded 404 qualifies only the structured reference in the generated client's error", () =>
    Effect.gen(function* () {
      const { a, b } = yield* twoMachines()
      const missing = "ses_0123456789abABCDEFGHIJ0123"
      const sessionId = `mb/${missing}`

      const original = yield* Effect.flip(
        b.cli(b.raw["server.session"]["session.get"]({ params: { sessionId: missing } })),
      )

      const error = yield* Effect.flip(a.cli(a.raw["server.session"]["session.get"]({ params: { sessionId } })))

      assert.ok(original instanceof SessionNotFound)
      assert.ok(error instanceof SessionNotFound)
      assert.strictEqual(error.sessionId, sessionId)
      assert.strictEqual(error.message, original.message)
      assert.strictEqual(error.action, original.action)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("forwarding preserves empty acknowledgments and qualifies log IDs without editing message text", () =>
    Effect.gen(function* () {
      const { a, asEntry } = yield* twoMachines()
      const api = a.raw["server.session"]

      const { sessionId } = yield* asEntry(
        api["session.run"]({ payload: { agent: "general", machine: MB, prompt: "start", callerEnv: {} } }),
      )

      const params = { sessionId }
      const text = onB(sessionId)

      assert.isUndefined(yield* a.cli(api["session.seen"]({ params, payload: { finishedTurns: 0 } })))
      yield* a.cli(api["session.send"]({ params, payload: { text } }))
      const page = yield* a.cli(api["experimental.session.log"]({ params, query: {} }))

      assert.isTrue(page.data.some((row) => row.type === "process.started"))

      for (const row of page.data) {
        assert.strictEqual(row.durable.aggregateId, sessionId)
        assert.include(row.data, { sessionId })
      }

      assert.include(page.data.findLast((row) => row.type === "session.inbox.enqueued")?.data, { text })
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a session on A lists the machines and reads mb's load, with the user's answer", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* twoMachines()
      const list = a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))

      const [listed] = yield* until(asEntry(list), (rows) => rows[0]?.status === "connected")

      assert.deepStrictEqual(yield* asEntry(list), yield* a.cli(list))
      assert.strictEqual(listed!.machineId, b.id)

      const load = yield* asEntry(a.raw["server.machine"]["experimental.machine.load"]({ query: { machine: MB } }))

      assert.isAbove(load.cpu.count, 0)
      assert.isAbove(load.memory.total, 0)
      assert.isAbove(
        (yield* asEntry(a.raw["server.machine"]["experimental.machine.load"]({ query: {} }))).memory.total,
        0,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
