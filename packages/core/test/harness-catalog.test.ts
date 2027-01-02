import { assert, describe, it } from "@effect/vitest"
import { Bus, HarnessChanged } from "@vibest/core/bus"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { PlatformNode } from "@vibest/core/effect/platform"
import { session, testIdentityLayer } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { pathsLayer } from "@vibest/core/fakes/files"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus, memorySqlOnly } from "@vibest/core/fakes/sqlite"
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
import { Harnesses } from "@vibest/core/harness/registry"
import { Identity } from "@vibest/core/identity"
import { Inbox } from "@vibest/core/inbox"
import { ProjectStore } from "@vibest/core/project/store"
import { SessionChat } from "@vibest/core/session/chat"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { Session } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"
import { LayerNode } from "@vibest/util/layer-node"
import { ConfigProvider, Effect, Fiber, Layer, Path, Predicate, PubSub, Queue, Stream } from "effect"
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
      lines.length === 0 ? undefined : lines.map((model, index) => ({ model, name: model, default: index === 0 })),
  },
})

const { models: _, ...unlisted } = fake("unlisted")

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
  install("unlisted", () => ({ exitCode: 1 }))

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
    Layer.provideMerge(
      harnessesLayer([fake("quick"), fake("hang"), { ...fake("old"), version: { min: "2.0.0" } }, unlisted]),
    ),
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

  it.effect("a harness without a model lister has an empty list, starts nothing and takes any model name", () => {
    const w = world()

    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* harnessModels("unlisted", null), [])
      assert.deepStrictEqual(yield* preflight("unlisted", null, "any-name"), [])
      assert.strictEqual(w.probes("unlisted"), 0)
    }).pipe(Effect.provide(w.layer))
  })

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

  it.effect(
    "switching a harness whose switchModel is default reads its model list again on the next call, while a session-only switch keeps the cache",
    () =>
      Effect.gen(function* () {
        let currentDefault = "opus"
        let claudeProbes = 0
        let piProbes = 0

        const files = new Map<string, number>([
          ["/bin/claude", 1],
          ["/bin/pi", 1],
        ])

        const spawner = FakeSpawner.make((call) => {
          if (call.command === "/bin/sh") return { stdout: "" }

          if (call.command === "claude") {
            claudeProbes += 1

            return { stdout: currentDefault === "opus" ? "opus\nsonnet\n" : "sonnet\nopus\n" }
          }

          if (call.command === "pi") {
            piProbes += 1

            return { stdout: "alpha\nbeta\n" }
          }

          return { exitCode: 127 }
        })

        const defs: ReadonlyArray<HarnessPlugin.HarnessDefinition> = [
          { ...fake("claude"), switchModel: "default" },
          { ...fake("pi"), switchModel: "session" },
        ]

        const handed = yield* Queue.unbounded<SessionModel.Switch>()
        const paths = pathsLayer(files)

        const env = LayerNode.compile(
          LayerNode.group([SessionChat.node, Harness.node, SessionStore.node, ProjectStore.node, Bus.node]),
          {
            replacements: [
              Identity.node.replace(testIdentityLayer),
              PlatformNode.sqlClientLayer.replace(
                Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly)),
              ),
              PlatformNode.secureRandom.replace(fakeRandom),
              Harnesses.node.replace(harnessesLayer(defs)),
              PlatformNode.childProcessSpawner.replace(spawner.layer),
              PlatformNode.fileSystem.replace(paths),
              PlatformNode.fileExecutable.replace(paths),
              PlatformNode.path.replace(Path.layer),
              Dispatch.node.replace(Layer.mock(Dispatch.Service, {})),
              Transcript.node.replace(Layer.mock(Transcript.Service, {})),
              Inbox.node.replace(
                Layer.mock(Inbox.Service, {
                  pulls: () => false,
                  hand: (_sessionId, _process, order) =>
                    "switchModel" in order ? Queue.offer(handed, order.switchModel) : Effect.succeed(false),
                }),
              ),
            ],
          },
        ).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", PATH: "/bin" }))))

        const CLAUDE_ID = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
        const PI_ID = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")

        yield* Effect.gen(function* () {
          const harness = yield* Harness.Service
          const chat = yield* SessionChat.Service
          const sessions = yield* SessionStore.Service
          const bus = yield* Bus.Service
          const project = yield* projectOf("/shop")

          yield* sessions.insertSession(session(CLAUDE_ID, { harnessId: "claude" }), project)
          yield* sessions.insertSession(session(PI_ID, { harnessId: "pi" }), project)
          const claudeProcess = (yield* sessions.currentProcessId(CLAUDE_ID))!
          const piProcess = (yield* sessions.currentProcessId(PI_ID))!

          yield* chat.report(CLAUDE_ID, claudeProcess, "claude", {
            model: { providerId: null, id: "opus", variant: "high" },
          })
          yield* chat.report(PI_ID, piProcess, "pi", {
            model: { providerId: null, id: "alpha", variant: null },
          })

          const defaultOf = (id: string) =>
            Effect.map(harness.models(id, null), ({ models }) => models.find((m) => m.default)?.model)

          assert.strictEqual(yield* defaultOf("claude"), "opus")
          assert.strictEqual(claudeProbes, 1)

          currentDefault = "sonnet"
          assert.strictEqual(yield* defaultOf("claude"), "opus")
          assert.strictEqual(claudeProbes, 1)

          const switchAndConfirm = (
            id: Session.Id,
            harnessId: string,
            processId: number,
            to: string,
            variant?: string,
          ) =>
            Effect.gen(function* () {
              const switching = yield* Effect.forkChild(
                chat.switchModel(id, {
                  model: { providerId: null, id: to, ...(variant !== undefined && { variant }) },
                }),
              )

              const taken = yield* Queue.take(handed)

              yield* chat.report(id, processId, harnessId, {
                model: { providerId: null, id: to, variant: variant ?? null },
                switched: { switchId: taken.switchId, failure: null },
              })
              yield* Fiber.join(switching)
            })

          const changes = yield* bus.subscribe([HarnessChanged])

          yield* switchAndConfirm(CLAUDE_ID, "claude", claudeProcess, "opus", "low")
          assert.strictEqual(yield* defaultOf("claude"), "opus")
          assert.strictEqual(claudeProbes, 1)
          assert.deepStrictEqual(
            (yield* PubSub.takeUpTo(changes, 10)).map((event) => event.data),
            [],
          )

          yield* switchAndConfirm(CLAUDE_ID, "claude", claudeProcess, "sonnet")
          assert.deepStrictEqual(
            (yield* PubSub.takeUpTo(changes, 10)).map((event) => event.data),
            [{ harness: "claude" }],
          )
          assert.strictEqual(yield* defaultOf("claude"), "sonnet")
          assert.strictEqual(claudeProbes, 2)

          assert.strictEqual(yield* defaultOf("pi"), "alpha")
          assert.strictEqual(piProbes, 1)
          yield* PubSub.takeUpTo(changes, 10)
          yield* switchAndConfirm(PI_ID, "pi", piProcess, "beta")
          assert.strictEqual(yield* defaultOf("pi"), "alpha")
          assert.strictEqual(piProbes, 1)
          assert.deepStrictEqual(
            (yield* PubSub.takeUpTo(changes, 10)).map((event) => event.data),
            [],
          )
        }).pipe(Effect.provide(env), Effect.scoped)
      }),
  )
})
