import { assert, describe, it } from "@effect/vitest"
import { Bus, DrainReleased, TerminalExited } from "@vibest/core/bus"
import { installBaseline } from "@vibest/core/database/migration"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Projectors } from "@vibest/core/reactor"
import { ProjectEvent } from "@vibest/schema/project-event"
import { SessionEvent } from "@vibest/schema/session-event"
import { Effect, Layer, PubSub } from "effect"
import { SqlClient } from "effect/sql"

const P = "prj_1111111111110000000000000P"
const MAIN = "ses_aaaaaaaaaaaa0000000000000A"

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

      const renamed = yield* bus.storedOf(MAIN, [SessionEvent.Renamed])
      assert.deepStrictEqual(
        renamed.map(({ data }) => data.title),
        ["a", "b", "c", "d"],
      )
    }).pipe(Effect.provide(memory())),
  )
})

const exited = { runtime: "r", terminal: { id: "t" }, processes: [] } as const
const released = {} as const

describe("subscribe", () => {
  it.effect("a subscriber of one type retains no other type, and several types keep publish order", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const one = yield* bus.subscribe([TerminalExited])
      const both = yield* bus.subscribe([TerminalExited, DrainReleased])
      const all = yield* bus.subscribe()
      const r1 = yield* bus.publish(DrainReleased, released)
      const r2 = yield* bus.publish(DrainReleased, released)
      const e1 = yield* bus.publish(TerminalExited, exited)
      const r3 = yield* bus.publish(DrainReleased, released)
      assert.deepStrictEqual(yield* PubSub.takeAll(one), [e1])
      assert.deepStrictEqual(yield* PubSub.takeAll(both), [r1, r2, e1, r3])
      assert.strictEqual((yield* PubSub.takeAll(all)).length, 4)
    }).pipe(Effect.provide(memory()), Effect.scoped),
  )
})
