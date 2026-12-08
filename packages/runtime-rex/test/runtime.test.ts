import { assert, describe, it } from "@effect/vitest"
import type * as VibestPlugin from "@vibest/plugin/effect"
import { Effect, Queue, Ref, Stream } from "effect"
import { TestClock } from "effect/testing"

import { type Connection, type Pushed, RexError } from "../src/client.ts"
import { make } from "../src/terminal-runtime.ts"

const terminal = { session: "session:s", block: "block:b" }

const processChanged = (name: string | null): Pushed => ({
  type: "event",
  payload: {
    type: "session_event",
    payload: {
      session_id: "session:s",
      event: {
        type: "block_event",
        payload: {
          block_id: "block:b",
          name: "process_changed",
          payload: { foreground: name === null ? null : { name } },
        },
      },
    },
  },
})

describe("runtime-rex against a fake Rex connection", () => {
  it.effect("keeps following the local Rex server however long it stays away", () =>
    Effect.gen(function* () {
      let attempts = 0

      const runtime = yield* make({
        connect: Effect.suspend(() => {
          attempts++

          return Effect.fail(new RexError({ method: "connect", code: "unreachable", message: "no server" }))
        }),
        socket: "/nowhere/server.sock",
        scope: yield* Effect.scope,
        shell: "/bin/sh",
      })

      yield* runtime.process(terminal).pipe(Effect.flip)

      for (let i = 0; i < 40; i++) yield* TestClock.adjust("30 seconds")

      assert.isAbove(attempts, 30)
    }).pipe(Effect.scoped),
  )

  it.live("a program run types that exits while the Enter is still being sent leaves the shell idle", () =>
    Effect.gen(function* () {
      const pushed = yield* Queue.unbounded<Pushed>()

      const connection: Connection = {
        revision: 31,
        pushed: Stream.fromQueue(pushed),
        call: (method, payload) => {
          if (method === "session.attach_all") return Effect.succeed({ sessions: [] })

          if (method === "block.method") return Effect.succeed({ last_exit: null, foreground: { name: "zsh" } })

          const event = payload["event"]

          const released =
            method === "block.event" &&
            JSON.stringify(event).includes('"key":"enter"') &&
            JSON.stringify(event).includes('"action":"release"')

          return released
            ? Queue.offerAll(pushed, [processChanged("true"), processChanged("zsh")]).pipe(
                Effect.andThen(Effect.sleep("100 millis")),
                Effect.as({}),
              )
            : Effect.succeed({})
        },
      }

      const runtime = yield* make({
        connect: Effect.succeed(connection),
        socket: "/fake/server.sock",
        scope: yield* Effect.scope,
        shell: "/bin/sh",
      })

      yield* runtime.process(terminal)
      yield* Effect.sleep("100 millis")
      yield* runtime.run!(terminal, { argv: ["/usr/bin/true"], env: {} })

      assert.deepStrictEqual(yield* runtime.process(terminal), { running: false })
    }).pipe(Effect.scoped),
  )

  it.live(
    "a new block's login wrapper is not a program, and the first real program's return to the shell is its exit",
    () =>
      Effect.gen(function* () {
        const pushed = yield* Queue.unbounded<Pushed>()
        let foreground: { name: string } | null = null

        const connection: Connection = {
          revision: 31,
          pushed: Stream.fromQueue(pushed),
          call: (method) => {
            if (method === "session.attach_all") return Effect.succeed({ sessions: [] })

            if (method === "block.method") return Effect.succeed({ last_exit: null, foreground })

            return Effect.succeed({})
          },
        }

        const runtime = yield* make({
          connect: Effect.succeed(connection),
          socket: "/fake/server.sock",
          scope: yield* Effect.scope,
          shell: "/bin/sh",
        })

        const seen = yield* Ref.make<ReadonlyArray<VibestPlugin.Runtime.RuntimeEvent>>([])
        yield* runtime.events.pipe(
          Stream.runForEach((event) => Ref.update(seen, (events) => [...events, event])),
          Effect.forkScoped,
        )

        const becomes = (name: string | null) =>
          Effect.sync(() => {
            foreground = name === null ? null : { name }
          }).pipe(
            Effect.andThen(Queue.offer(pushed, processChanged(name))),
            Effect.andThen(Effect.sleep("50 millis")),
            Effect.andThen(runtime.process(terminal)),
          )

        const exits = Ref.get(seen).pipe(Effect.map((events) => events.filter((e) => e.type === "exited").length))

        assert.deepStrictEqual(yield* becomes(null), { running: true })
        assert.deepStrictEqual(yield* becomes("/usr/bin/login"), { running: true })
        assert.deepStrictEqual(yield* becomes("-zsh"), { running: false })
        assert.strictEqual(yield* exits, 0)

        assert.deepStrictEqual(yield* becomes("pi"), { running: true })
        assert.deepStrictEqual(yield* becomes("-zsh"), { running: false })
        assert.strictEqual(yield* exits, 1)
      }).pipe(Effect.scoped),
  )

  it.live(
    "a job's own child caught before its exec reads as a shell under the login shell: still running, no exit",
    () =>
      Effect.gen(function* () {
        const pushed = yield* Queue.unbounded<Pushed>()

        let foreground = { name: "pi" }
        const ancestors = [{ name: "-zsh" }, { name: "login" }]

        const connection: Connection = {
          revision: 31,
          pushed: Stream.fromQueue(pushed),
          call: (method) => {
            if (method === "session.attach_all") return Effect.succeed({ sessions: [] })

            if (method === "block.method") return Effect.succeed({ last_exit: null, foreground, ancestors })

            return Effect.succeed({})
          },
        }

        const runtime = yield* make({
          connect: Effect.succeed(connection),
          socket: "/fake/server.sock",
          scope: yield* Effect.scope,
          shell: "/bin/sh",
        })

        const seen = yield* Ref.make<ReadonlyArray<VibestPlugin.Runtime.RuntimeEvent>>([])
        yield* runtime.events.pipe(
          Stream.runForEach((event) => Ref.update(seen, (events) => [...events, event])),
          Effect.forkScoped,
        )

        assert.deepStrictEqual(yield* runtime.process(terminal), { running: true })
        yield* Queue.offer(pushed, processChanged("pi"))
        yield* Effect.sleep("50 millis")
        foreground = { name: "zsh" }
        yield* Queue.offer(pushed, processChanged("zsh"))
        yield* Effect.sleep("50 millis")

        assert.deepStrictEqual(yield* runtime.process(terminal), { running: true })
        assert.deepStrictEqual(
          (yield* Ref.get(seen)).filter((e) => e.type === "exited"),
          [],
        )
      }).pipe(Effect.scoped),
  )
})
