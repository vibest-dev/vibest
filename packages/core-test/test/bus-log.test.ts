import { assert, describe, it } from "@effect/vitest"
import { Bus, RuntimeReset, TerminalExited } from "@vibest/core/bus"
import { installBaseline } from "@vibest/core/database/migration"
import { Projectors } from "@vibest/core/reactor"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer, PubSub } from "effect"
import { SqlClient } from "effect/sql"

const P = "11111111-1111-4111-8111-111111111111"
const MAIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

const memory = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const opened = Effect.gen(function* () {
  yield* installBaseline
  const bus = yield* Bus.Service
  const subscription = yield* bus.subscribe()
  const published = PubSub.takeUpTo(subscription, Number.MAX_SAFE_INTEGER)
  const sql = yield* SqlClient.SqlClient

  return { bus, published, sql }
})

describe("log", () => {
  const project = { projectId: P, directory: "/w/app", repositories: [] }

  const session = (sessionId: string) => ({
    sessionId,
    projectId: P,
    agent: "main",
    title: "n",
    directory: "",
    harness: "claude",
    runtime: "herdr",
  })

  it.effect("a session's log page starts after a seq and says whether more follow", () =>
    Effect.gen(function* () {
      const { bus } = yield* opened
      yield* bus.transaction(
        Effect.gen(function* () {
          yield* bus.publish(ProjectEvent.Created, project)
          yield* bus.publish(SessionEvent.Created, session(MAIN))

          for (const title of ["a", "b", "c", "d"]) yield* bus.publish(SessionEvent.Renamed, { sessionId: MAIN, title })
        }),
      )

      const first = yield* bus.logPage(MAIN, 0, 2)
      const rest = yield* bus.logPage(MAIN, 2, 10)
      assert.deepStrictEqual([first.events.map((e) => e.durable.seq), first.more], [[1, 2], true])
      assert.deepStrictEqual([rest.events.map((e) => e.durable.seq), rest.more], [[3, 4, 5], false])
    }).pipe(Effect.provide(memory())),
  )
})

const exited = { runtime: "r", terminal: { id: "t" }, processes: [] } as const
const released = { runtime: "r" } as const

describe("subscribe", () => {
  it.effect("a subscriber of one type retains no other type, and several types keep publish order", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const one = yield* bus.subscribe([TerminalExited])
      const both = yield* bus.subscribe([TerminalExited, RuntimeReset])
      const all = yield* bus.subscribe()
      const r1 = yield* bus.publish(RuntimeReset, released)
      const r2 = yield* bus.publish(RuntimeReset, released)
      const e1 = yield* bus.publish(TerminalExited, exited)
      const r3 = yield* bus.publish(RuntimeReset, released)
      assert.deepStrictEqual(yield* PubSub.takeAll(one), [e1])
      assert.deepStrictEqual(yield* PubSub.takeAll(both), [r1, r2, e1, r3])
      assert.strictEqual((yield* PubSub.takeAll(all)).length, 4)
    }).pipe(Effect.provide(memory()), Effect.scoped),
  )
})
