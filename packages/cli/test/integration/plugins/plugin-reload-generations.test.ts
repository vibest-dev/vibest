import { assert, describe, it } from "@effect/vitest"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { makePluginLoader } from "@vibest/cli/vibestd/plugin-loader.bun"
import { type Candidate, PluginLoader } from "@vibest/core/plugin"
import { Plugin } from "@vibest/plugin/builtin"
import { Effect, Fiber, FileSystem, Layer, Path } from "effect"
import { TestClock } from "effect/testing"

import { event, supervise } from "./plugin-host.ts"

const events: Array<string> = []

const builtin: Candidate = {
  source: "builtin:harness-x",
  revision: "1",
  options: {},
  plugin: Plugin.define({
    id: "harness-x",
    effect: (ctx) =>
      Effect.gen(function* () {
        events.push("setup")
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push("close")))
        yield* ctx.session.hook("start.before", () => Effect.void)
      }),
  }),
}

const plugin = (id: string) => `// gate:${id}
import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
export default Plugin.define({ id: "${id}", effect: () => Effect.void })
`

const until = Effect.fn("until")(function* (what: string, done: () => boolean) {
  for (let i = 0; i < 3000 && !done(); i++) {
    yield* TestClock.withLive(Effect.sleep("20 millis"))
    yield* TestClock.adjust("150 millis")
  }

  if (!done()) return yield* Effect.die(`gave up waiting for ${what}`)
})

describe("plugins: builtins follow the latest config", () => {
  it.effect(
    "a removal that arrives while user plugins are still importing takes the builtin off at once, so a start does not run it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path

        const dir = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ directory: import.meta.dirname, prefix: ".tmp-" }),
        )

        yield* fs.makeDirectory(path.join(dir, "plugins"))
        const config = path.join(dir, "vibest.json")
        let release!: () => void
        const gate = new Promise<void>((resolve) => (release = resolve))
        const entered = new Set<string>()
        const platform = makePluginLoader()

        const loader: PluginLoader["Service"] = {
          ...platform,
          prepare: Effect.void,
          builtin: () => true,
          load: async (entry, builtin) => {
            const name = /gate:(\w+)/.exec(await Bun.file(entry).text())?.[1]

            if (name !== undefined) {
              entered.add(name)
              await gate
            }

            return platform.load(entry, builtin)
          },
        }

        yield* fs.writeFileString(config, `{ "plugins": ["-harness-x"] }`)

        const plugins = yield* supervise(dir, Layer.succeed(PluginLoader, loader), [builtin])

        assert.deepStrictEqual(events, [])

        yield* fs.writeFileString(config, `{ "plugins": [] }`)
        yield* fs.writeFileString(path.join(dir, "plugins", "slow.ts"), plugin("slow"))
        yield* until("the slow import", () => entered.has("slow"))
        yield* until("the restored builtin", () => events.at(-1) === "setup")

        yield* fs.writeFileString(config, `{ "plugins": ["-harness-x"] }`)
        yield* until("the removal", () => events.at(-1) === "close")

        const starting = yield* Effect.forkChild(plugins.start({ ...event, harnesses: [] }))
        release()
        yield* until("the start", () => starting.pollUnsafe() !== undefined)
        const decision = yield* Fiber.join(starting)
        assert.isFalse(
          decision.trace.some((t) => t.plugin === "harness-x"),
          "the removed builtin ran",
        )
      }).pipe(Effect.scoped, Effect.provide(services)),
    { timeout: 120_000 },
  )
})
