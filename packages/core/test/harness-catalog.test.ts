import { assert, describe, it } from "@effect/vitest"
import { Bus, HarnessChanged } from "@vibest/core/bus"
import { pathsLayer } from "@vibest/core/fakes/files"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import {
  FAILED_MODELS_TTL,
  Harness,
  harnessGet,
  harnessList,
  harnessModels,
  MODELS_TTL,
  preflight,
} from "@vibest/core/harness"
import { MODELS_TIMEOUT } from "@vibest/core/harness/models"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, Fiber, Layer, Path, Predicate, PubSub, Stream } from "effect"
import { TestClock } from "effect/testing"

const fake = (id: string): HarnessPlugin.HarnessDefinition => ({
  id,
  binary: id,
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  promptArgs: [],
  launchArgs: () => [],
  models: {
    args: () => [],
    answer: (lines) =>
      lines.length === 0 ? undefined : lines.map((model) => ({ model, name: model, default: false })),
  },
})

const world = () => {
  const installed = new Map<string, () => FakeSpawner.Process>()
  const files = new Map<string, number>()
  const counted = new Map<string, number>()
  const versionProbes = new Map<string, number>()
  const signedIn = { now: false }

  const install = (id: string, run: () => FakeSpawner.Process) => {
    installed.set(id, run)
    files.set(`/shipped/${id}`, 0)
    files.set(`/bin/${id}`, (files.get(`/bin/${id}`) ?? 0) + 1)
  }

  install("quick", () => ({ stdout: "quick-model\n" }))
  install("hang", () => (signedIn.now ? { stdout: "hang-model\n" } : { stdout: Stream.never }))
  install("old", () => ({ stdout: "old 1.0.0\n" }))

  const spawner = FakeSpawner.make((call) => {
    if (call.command === "/bin/sh") {
      const id = call.args.at(-1) ?? ""

      return { stdout: installed.has(id) ? `/bin/${id}\n` : "" }
    }

    const id = call.command.replace("/bin/", "")

    if (call.args.includes("--version")) {
      versionProbes.set(id, (versionProbes.get(id) ?? 0) + 1)

      return installed.has(id) ? { stdout: `${id} 1.0.0\n` } : { exitCode: 127 }
    }

    counted.set(id, (counted.get(id) ?? 0) + 1)

    return installed.get(id)?.() ?? { exitCode: 127 }
  })

  const layer = Harness.layer.pipe(
    Layer.provideMerge(memoryBus),
    Layer.provideMerge(harnessesLayer([fake("quick"), fake("hang"), { ...fake("old"), version: { min: "2.0.0" } }])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make("/home/vibest"))),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => ({ harnesses: "/shipped" }))),
    Layer.provideMerge(Layer.mergeAll(spawner.layer, pathsLayer(files), Path.layer)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", PATH: "/bin" }))),
  )

  const probes = (id: string) => counted.get(id) ?? 0

  const started = (id: string, times = 1): Effect.Effect<void> =>
    Effect.suspend(() =>
      probes(id) >= times
        ? Effect.void
        : Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10))).pipe(
            Effect.andThen(started(id, times)),
          ),
    )

  const signIn = () => {
    signedIn.now = true
  }

  return { layer, probes, versions: (id: string) => versionProbes.get(id) ?? 0, started, install, signIn }
}

const models = (id: string) => Effect.flatMap(Harness.Service, (harness) => harness.models(id, null))

describe("harness availability and models", () => {
  it.effect("lists availability without waiting on a model listing that never answers", () => {
    const w = world()

    return Effect.gen(function* () {
      const changes = yield* Effect.flatMap(Bus.Service, (bus) => bus.subscribe([HarnessChanged]))
      const hanging = yield* Effect.forkChild(models("hang"))
      yield* w.started("hang")
      const rows = yield* harnessList

      assert.deepStrictEqual(
        rows
          .filter((r) => ["quick", "hang", "old"].includes(r.harnessId))
          .map((r) => [r.harnessId, r.status.type, r.listing.type]),
        [
          ["quick", "available", "pending"],
          ["hang", "available", "pending"],
          ["old", "outdated", "pending"],
        ],
      )
      yield* TestClock.adjust(MODELS_TIMEOUT)
      assert.include((yield* Fiber.join(hanging)).failure?.message, "hang did not list its models")
      const listing = (yield* harnessGet("hang")).listing
      assert.strictEqual(listing.type, "failed")
      assert.include(listing.type === "failed" ? listing.message : "", "hang did not list its models")
      assert.deepStrictEqual(
        (yield* PubSub.takeAll(changes)).map((event) => event.data),
        [{ harness: "hang" }],
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect(
    "remembers a failed listing: until its retry time, later reads answer at once with the same problem",
    () => {
      const w = world()

      return Effect.gen(function* () {
        const first = yield* Effect.forkChild(models("hang"))
        yield* w.started("hang")
        yield* TestClock.adjust(MODELS_TIMEOUT)
        const failed = (yield* Fiber.join(first)).failure?.message
        assert.include(failed, "hang did not list its models")

        w.signIn()
        assert.strictEqual((yield* models("hang")).failure?.message, failed)
        assert.strictEqual(w.probes("hang"), 1)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect(
    "past the retry time of a failed listing, a start and a models call wait for one new listing and answer with its result",
    () => {
      const w = world()

      return Effect.gen(function* () {
        const first = yield* Effect.forkChild(models("hang"))
        yield* w.started("hang")
        yield* TestClock.adjust(MODELS_TIMEOUT)
        assert.include((yield* Fiber.join(first)).failure?.message, "hang did not list its models")

        w.signIn()
        yield* TestClock.adjust(FAILED_MODELS_TTL)

        const [startable, listed] = yield* Effect.all([preflight("hang", null, null), harnessModels("hang", null)], {
          concurrency: "unbounded",
        })

        assert.deepStrictEqual(
          startable.map((m) => m.model),
          ["hang-model"],
        )
        assert.deepStrictEqual(
          listed.map((m) => m.modelId),
          ["hang-model"],
        )
        assert.strictEqual(w.probes("hang"), 2)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect("keeps the models it knows when a later listing takes too long, and lists again after 30 seconds", () => {
    const w = world()
    const busy = { now: false }
    w.install("quick", () => ({ stdout: busy.now ? Stream.never : "quick-model\n" }))

    return Effect.gen(function* () {
      yield* models("quick")
      const { listing } = yield* harnessGet("quick")
      const changes = yield* Effect.flatMap(Bus.Service, (bus) => bus.subscribe([HarnessChanged]))

      busy.now = true
      yield* TestClock.adjust(MODELS_TTL)
      yield* models("quick")
      yield* w.started("quick", 2)
      yield* TestClock.adjust(MODELS_TIMEOUT)
      yield* PubSub.take(changes)

      assert.deepStrictEqual((yield* harnessGet("quick")).listing, listing)
      const known = yield* models("quick")
      assert.isNull(known.failure)
      assert.deepStrictEqual(
        known.models.map((m) => m.model),
        ["quick-model"],
      )

      yield* TestClock.adjust(FAILED_MODELS_TTL)
      yield* models("quick")
      yield* w.started("quick", 3)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("a model has the name and the efforts the running harness gives it, and its id until then", () => {
    const listed = Effect.flatMap(Harness.Service, (harness) => harness.models("quick", "zai")).pipe(
      Effect.map((listing) => listing.models.map(({ name, efforts }) => [name, efforts])),
    )

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      const known = { providerId: "zai", id: "quick-model", variants: ["low"] }
      assert.deepStrictEqual(yield* listed, [["quick-model", undefined]])

      yield* harness.setVariants("quick", [{ ...known, name: "Quick Model" }])
      assert.deepStrictEqual(yield* listed, [["Quick Model", ["low"]]])

      yield* harness.setVariants("quick", [{ ...known, name: "" }])
      assert.deepStrictEqual(yield* listed, [["quick-model", ["low"]]])
    }).pipe(Effect.provide(world().layer))
  })

  it.effect(
    "lists again at once when the binary is replaced: the read that sees it announces the row as pending, the end of the listing announces it again",
    () => {
      const w = world()

      return Effect.gen(function* () {
        assert.deepStrictEqual(
          (yield* models("quick")).models.map((m) => m.model),
          ["quick-model"],
        )
        yield* models("quick")
        assert.strictEqual(w.probes("quick"), 1)

        w.install("quick", () => ({ stdout: "quick-model-2\n" }))

        const changes = yield* Effect.flatMap(Bus.Service, (bus) => bus.subscribe([HarnessChanged]))
        assert.strictEqual((yield* harnessGet("quick")).listing.type, "pending")
        yield* harnessGet("quick")

        assert.deepStrictEqual(
          (yield* models("quick")).models.map((m) => m.model),
          ["quick-model-2"],
        )
        assert.strictEqual(w.probes("quick"), 2)
        assert.deepStrictEqual(
          (yield* PubSub.takeAll(changes)).map((event) => event.data),
          [{ harness: "quick" }, { harness: "quick" }],
        )
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect("probes a harness's version once per list", () => {
    const w = world()

    return Effect.gen(function* () {
      const old = (yield* harnessList).find((r) => r.harnessId === "old")

      assert.strictEqual(old?.version, "1.0.0")
      assert.strictEqual(old?.status.type, "outdated")
      assert.include(old?.status.type === "outdated" ? old.status.message : "", "old 1.0.0 is too old")
      assert.strictEqual(w.versions("old"), 1)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect(
    "the models call fails explicitly: unknown, cannot start, and a failed listing with its reason and retry time",
    () => {
      const w = world()

      return Effect.gen(function* () {
        const unknown = yield* Effect.flip(harnessModels("nosuch", null))
        assert.isTrue(
          Predicate.isTagged(unknown, "HarnessNotFound") &&
            ["quick", "hang", "old"].every((id) => unknown.known.includes(id)),
          JSON.stringify(unknown),
        )

        const old = yield* Effect.flip(harnessModels("old", null))
        assert.isTrue(
          Predicate.isTagged(old, "HarnessUnavailable") && old.status?.type === "outdated",
          JSON.stringify(old),
        )

        const hanging = yield* Effect.forkChild(Effect.flip(harnessModels("hang", null)))
        yield* w.started("hang")
        yield* TestClock.adjust(MODELS_TIMEOUT)
        const failed = yield* Fiber.join(hanging)
        assert.isTrue(
          Predicate.isTagged(failed, "HarnessListingFailed") &&
            failed.reason === "timeout" &&
            failed.retryAt - failed.listedAt === 30_000 &&
            failed.message.includes("hang did not list its models within 15 seconds"),
          JSON.stringify(failed),
        )
      }).pipe(Effect.provide(w.layer))
    },
  )
})
