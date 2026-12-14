import { assert, describe, it } from "@effect/vitest"
import { hostReplacements, PATH_WITHOUT_HARNESS_CLIS } from "@vibest/cli/fakes/fakes"
import { replacements as vibestdReplacements } from "@vibest/cli/vibestd/bun"
import { server } from "@vibest/cli/vibestd/host.bun"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { Bus, DrainReleased } from "@vibest/core/bus"
import { attachPlace, specHits } from "@vibest/core/caller"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { hereIdentity } from "@vibest/core/fakes/harnesses"
import { unusedRuntime } from "@vibest/core/fakes/runtime"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Builtins, builtinsNode } from "@vibest/core/plugin"
import type { Caller } from "@vibest/core/plugin/domains"
import { Runtimes, make as makeRuntimes, type RuntimeEvent } from "@vibest/core/runtime/registry"
import { Plugin } from "@vibest/plugin/builtin"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { run as runServe } from "@vibest/server/serve"
import { ConfigProvider, Effect, FileSystem, Layer, Path, PubSub, Queue, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

const runtime = (id: string, env: ReadonlyArray<string>): Caller => ({
  id,
  env,
  terminal: (values) => Effect.succeed({ id: env.map((key) => values[key]).join("/") }),
})

const plugins = [
  runtime("hc", ["HC_TERMINAL_ID", "HC_TERMINAL_SOCKET"]),
  runtime("herdr", ["HERDR_PANE_ID", "HERDR_SOCKET_PATH"]),
  runtime("rex", ["REX_PANE"]),
]

describe("the runtime registry", () => {
  const definition = (id: string, env: ReadonlyArray<string>, events: Stream.Stream<RuntimeEvent> = Stream.never) =>
    unusedRuntime(
      id,
      {
        env,
        terminal: (values: Readonly<Record<string, string | undefined>>) =>
          Effect.succeed(values[env[0]!] === undefined ? undefined : { id: values[env[0]!]! }),
      },
      { events },
    )

  it.effect(
    "the first registered definition wins detection, its caller variables leave vibestd's environment, and a removed definition's events stop",
    () =>
      Effect.gen(function* () {
        const dropped: Array<string> = []
        const bus = yield* Bus.Service
        const seen = yield* bus.subscribe()

        const runtimes = yield* makeRuntimes.pipe(
          Effect.provideService(Runtimes.HostEnv, { drop: (names) => void dropped.push(...names) }),
          Effect.provideService(Runtimes.TerminalProcesses, () => Effect.succeed([])),
          Effect.provide(hereIdentity),
        )

        const queue = yield* Queue.unbounded<RuntimeEvent>()
        yield* runtimes.transform((editor) => editor.add(definition("hc", ["HC_ID"])))

        const herdr = yield* runtimes.transform((editor) =>
          editor.add(definition("herdr", ["HERDR_ID"], Stream.fromQueue(queue))),
        )

        const env = { HC_ID: "t1", HERDR_ID: "p1" }
        assert.deepStrictEqual(
          attachPlace({ runtime: undefined, hits: yield* specHits(yield* runtimes.callers, env) }),
          {
            type: "terminal",
            runtime: "hc",
            terminal: { id: "t1" },
          },
        )
        assert.includeMembers(dropped, ["HC_ID", "HERDR_ID"])
        const exited = (id: string): RuntimeEvent => ({ type: "exited", terminal: { id } })

        const until = (type: "terminal.exited" | "drain.released") =>
          Effect.gen(function* () {
            const passed: Array<string> = []

            for (;;) {
              const event = yield* PubSub.take(seen)

              if (event.type === "terminal.exited") passed.push(event.data.terminal["id"]!)

              if (event.type === type) return passed
            }
          })

        yield* Queue.offer(queue, exited("first"))
        assert.deepStrictEqual(yield* until("terminal.exited"), ["first"])
        yield* herdr.dispose
        yield* Queue.offer(queue, exited("after"))

        for (let i = 0; i < 20; i++) yield* Effect.yieldNow
        yield* bus.publish(DrainReleased, {})
        assert.deepStrictEqual(yield* until("drain.released"), [])
        assert.deepStrictEqual(
          (yield* runtimes.all).map((runtime) => runtime.id),
          ["hc"],
        )
      }).pipe(Effect.scoped, Effect.provide(memoryBus)),
  )
})

describe("caller runtimes", () => {
  it.effect("without an earlier runtime's environment the next one in load order wins", () =>
    Effect.gen(function* () {
      const hits = yield* specHits(plugins, {
        REX_PANE: "rex-9",
        HERDR_PANE_ID: "p1",
        HERDR_SOCKET_PATH: "/herdr.sock",
      })

      assert.deepStrictEqual(attachPlace({ runtime: undefined, hits }), {
        type: "terminal",
        runtime: "herdr",
        terminal: { id: "p1//herdr.sock" },
      })
    }),
  )

  it.effect("terminal() runs only for the first detected runtime, or the runtime --runtime names", () =>
    Effect.gen(function* () {
      const calls: Array<string> = []

      const watch = (id: string, env: ReadonlyArray<string>, terminal: string, fail = false): Caller => ({
        id,
        env,
        terminal: () => {
          calls.push(id)

          return fail ? Effect.fail(`${id} down`) : Effect.succeed({ id: terminal })
        },
      })

      const env = {
        HC_TERMINAL_ID: "t1",
        HC_TERMINAL_SOCKET: "/hc.sock",
        HERDR_PANE_ID: "p1",
        HERDR_SOCKET_PATH: "/herdr.sock",
      }

      const hits = yield* specHits(
        [
          watch("hc", ["HC_TERMINAL_ID", "HC_TERMINAL_SOCKET"], "hc-term"),
          watch("herdr", ["HERDR_PANE_ID", "HERDR_SOCKET_PATH"], "herdr-term", true),
        ],
        env,
      )

      assert.deepStrictEqual(calls, ["hc"])
      assert.deepStrictEqual(attachPlace({ runtime: undefined, hits }), {
        type: "terminal",
        runtime: "hc",
        terminal: { id: "hc-term" },
      })
      calls.length = 0

      const named = yield* specHits(
        [
          watch("hc", ["HC_TERMINAL_ID", "HC_TERMINAL_SOCKET"], "hc-term", true),
          watch("herdr", ["HERDR_PANE_ID", "HERDR_SOCKET_PATH"], "herdr-term"),
        ],
        env,
        "herdr",
      )

      assert.deepStrictEqual(calls, ["herdr"])
      assert.deepStrictEqual(attachPlace({ runtime: "herdr", hits: named }), {
        type: "terminal",
        runtime: "herdr",
        terminal: { id: "herdr-term" },
      })
      calls.length = 0

      const detached = yield* specHits(
        [
          watch("hc", ["HC_TERMINAL_ID", "HC_TERMINAL_SOCKET"], "hc-term", true),
          watch("herdr", ["HERDR_PANE_ID", "HERDR_SOCKET_PATH"], "herdr-term", true),
        ],
        env,
        undefined,
        true,
      )

      assert.deepStrictEqual(calls, [])
      assert.deepStrictEqual(attachPlace({ runtime: undefined, hits: detached, detach: true }), {
        type: "launch",
        runtime: "hc",
      })
    }),
  )

  it.live(
    "a user runtime env key does not reach a process vibestd starts",
    () =>
      Effect.gen(function* () {
        const key = "VIBEST_USER_RUNTIME_ID"
        const previous = process.env[key]
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (previous === undefined) delete process.env[key]
            else process.env[key] = previous
          }),
        )
        process.env[key] = "leaked"
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* tempDirectory("vibest-caller-plugins-")
        yield* fs.makeDirectory(path.join(dir, "plugins"))

        const user = Plugin.define({
          id: "runtime-user",
          effect: (context) =>
            context.runtime
              .transform((editor) =>
                editor.add(
                  unusedRuntime(
                    "user",
                    { env: [key], terminal: () => Effect.succeed(undefined) },
                    {
                      events: Stream.make({
                        type: "runtime" as const,
                        status: { status: "offline" as const, reason: "test" },
                      }).pipe(Stream.concat(Stream.never)),
                    },
                  ),
                ),
              )
              .pipe(Effect.asVoid),
        })

        const replacements = [
          ...vibestdReplacements,
          ...hostReplacements,
          builtinsNode.replace(
            Layer.succeed(Builtins, [{ source: "builtin:runtime-user", revision: "-", options: {}, plugin: user }]),
          ),
        ]

        const layout = yield* Layout.make(dir)
        yield* runServe(server, replacements).pipe(
          Effect.provideService(Layout, layout),
          Effect.provideService(VibestCommand, ["/bin/vibest"]),
          Effect.provide(
            ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: dir, PATH: PATH_WITHOUT_HARNESS_CLIS })),
          ),
          Effect.forkScoped,
        )
        yield* Effect.gen(function* () {
          while (process.env[key] !== undefined) yield* Effect.sleep("20 millis")
        }).pipe(
          Effect.timeoutOrElse({ duration: "15 seconds", orElse: () => Effect.die("caller env was not dropped") }),
        )

        const out = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
          ChildProcess.make("sh", ["-c", `printf %s "\${${key}-}"`]),
        )

        assert.strictEqual(out, "")
      }).pipe(Effect.provide(services)),
    60_000,
  )
})
