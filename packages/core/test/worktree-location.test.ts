import { assert, describe, it } from "@effect/vitest"
import { Config } from "@vibest/core/config"
import { WorktreeLocation } from "@vibest/core/worktree/location"
import { Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, FileSystem, Layer, Path, PubSub, Stream } from "effect"

const HOME = "/home/u"
const VIBEST = "/home/u/.vibest"
const PROJECT = "/src/shop"

const withConfig = (worktree: Config.Loaded["worktree"]) =>
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<Config.Loaded>()

    const config = Layer.succeed(
      Config.Service,
      Config.Service.of({
        current: Effect.succeed({ ...Config.empty, worktree }),
        changes: Stream.fromPubSub(changes),
      }),
    )

    const layer = WorktreeLocation.layer.pipe(
      Layer.provide(config),
      Layer.provide(Layer.effect(Layout, Layout.make(VIBEST))),
      Layer.provide(Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({ realPath: (p) => Effect.succeed(p) }))),
      Layer.provide(Path.layer),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME }))),
    )

    const change = (next: Config.Loaded["worktree"]) => PubSub.publish(changes, { ...Config.empty, worktree: next })

    return { layer, change }
  })

const parentWith = (directory: string | undefined) =>
  Effect.gen(function* () {
    const { layer } = yield* withConfig(directory === undefined ? undefined : { directory })

    return yield* WorktreeLocation.Service.use((location) => location.parentFor(PROJECT)).pipe(Effect.provide(layer))
  })

describe("WorktreeLocation", () => {
  it.effect("worktree.directory: unset, absolute, ~/ and relative to the project's checkout", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* parentWith(undefined), "/home/u/.vibest/worktrees")
      assert.strictEqual(yield* parentWith("/Volumes/SSD/wt"), "/Volumes/SSD/wt")
      assert.strictEqual(yield* parentWith("~/wt"), "/home/u/wt")
      assert.strictEqual(yield* parentWith("../wt"), "/src/wt")
    }),
  )

  it.effect("a vibest.json change is applied to the next allocation", () =>
    Effect.gen(function* () {
      const { layer, change } = yield* withConfig(undefined)

      yield* Effect.gen(function* () {
        const location = yield* WorktreeLocation.Service
        assert.strictEqual(yield* location.parentFor(PROJECT), "/home/u/.vibest/worktrees")
        yield* change({ directory: "/Volumes/SSD/wt" })
        yield* Effect.yieldNow
        assert.strictEqual(yield* location.parentFor(PROJECT), "/Volumes/SSD/wt")
      }).pipe(Effect.provide(layer))
    }),
  )

  it.effect("a worktree under the default or the configured parent is vibest's; any other folder is not", () =>
    Effect.gen(function* () {
      const { layer } = yield* withConfig({ directory: "/Volumes/SSD/wt" })

      yield* Effect.gen(function* () {
        const location = yield* WorktreeLocation.Service
        assert.isTrue(yield* location.managed("/home/u/.vibest/worktrees/shop/ab12", PROJECT))
        assert.isTrue(yield* location.managed("/Volumes/SSD/wt/shop/ab12", PROJECT))
        assert.isFalse(yield* location.managed("/Volumes/SSD/wt-other/shop", PROJECT))
        assert.isFalse(yield* location.managed(PROJECT, PROJECT))
      }).pipe(Effect.provide(layer))
    }),
  )

  it.effect("a checkout under the configured parent stays the user's; only <parent>/<repo>/<id> is vibest's", () =>
    Effect.gen(function* () {
      const { layer } = yield* withConfig({ directory: "~/src" })
      const checkout = "/home/u/src/org/shop"

      yield* Effect.gen(function* () {
        const location = yield* WorktreeLocation.Service
        assert.strictEqual(yield* location.parentFor(checkout), "/home/u/src")
        assert.isFalse(yield* location.managed(checkout, checkout))
        assert.isFalse(yield* location.managed("/home/u/src/other/shop", checkout))
        assert.isTrue(yield* location.managed("/home/u/src/shop/ab12", checkout))
      }).pipe(Effect.provide(layer))
    }),
  )
})
