import { assert, describe, it } from "@effect/vitest"
import { hereIdentity, noHostEnv, noTerminalProcesses } from "@vibest/core/fakes/harnesses"
import { unusedRuntime } from "@vibest/core/fakes/runtime"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Effect, Layer, Ref } from "effect"

const layer = Runtimes.layer.pipe(
  Layer.provideMerge(memoryBus),
  Layer.provide(noHostEnv),
  Layer.provide(noTerminalProcesses),
  Layer.provide(hereIdentity),
)

describe("a runtime's link", () => {
  it.effect(
    "is read when another environment asks, so a server that started after the runtime came online is seen",
    () =>
      Effect.gen(function* () {
        const runtimes = yield* Runtimes.Service
        const server = yield* Ref.make<Readonly<Record<string, string>>>({ session: "default" })
        yield* runtimes.transform((editor) =>
          editor.add(unusedRuntime("fake", undefined, { link: () => Ref.get(server) })),
        )

        const linkOf = Effect.map(runtimes.here, (rows) => rows.find((row) => row.runtime === "fake")?.link)

        while ((yield* runtimes.here).find((row) => row.runtime === "fake")?.status !== "online") yield* Effect.yieldNow
        assert.deepStrictEqual(yield* linkOf, { session: "default" })

        yield* Ref.set(server, { session: "default", version: "0.9.5", detached: "no" })
        assert.deepStrictEqual(yield* linkOf, { session: "default", version: "0.9.5", detached: "no" })
      }).pipe(Effect.provide(layer)),
  )
})
