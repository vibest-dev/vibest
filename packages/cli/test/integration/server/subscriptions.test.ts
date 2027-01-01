import { assert, describe, it } from "@effect/vitest"
import { agentsLayer } from "@vibest/cli/fakes/agents"
import { memoryPluginHost } from "@vibest/cli/fakes/plugin-host"
import { makePlugins } from "@vibest/cli/fakes/session"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { testIdentity } from "@vibest/core/fakes/db"
import { runtimesLayer, subscriptionsLayer, harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { Harness } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { Subscriptions } from "@vibest/core/harness/subscriptions"
import { claude, claudePlugin, pi, piPlugin } from "@vibest/plugin-harnesses"
import { type Harness as HarnessTypes, Plugin } from "@vibest/plugin/builtin"
import { HarnessUnavailable } from "@vibest/schema/session"
import { ConfigProvider, Context, Effect, Fiber, FileSystem, Layer, Logger, Stream } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { TestClock } from "effect/testing"

const CLAUDE_SECRET = "claude-token-do-not-log"
const PI_SECRET = "pi-key-do-not-log"

const claudeStatus = JSON.stringify({
  loggedIn: true,
  authMethod: "claude.ai",
  subscriptionType: "max",
  email: "a@b.c",
})

interface Spawned {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly stdin: unknown
}

const harnessLayer = (installed: ReadonlyArray<string>) =>
  Layer.succeed(Harness.Service, {
    available: (id) => Effect.succeed(installed.includes(id)),
    lookUp: () => Effect.die("unused"),
    path: Effect.succeed("/usr/bin:/bin"),
    followLoginShell: () => Effect.forkDetach(Effect.void),
    loginEnv: () => Effect.succeed(undefined),
    plugin: (id) => Effect.fail(new HarnessUnavailable({ harness: id, message: "unused" })),
    models: () => Effect.die("unused"),
    listing: () => Effect.die("unused"),
    setup: () => Effect.die("unused"),
    install: () => Effect.die("unused"),
    check: () => Effect.die("unused"),
    upgrade: () => Effect.succeed(undefined),
    seen: () => Effect.void,
    setVariants: () => Effect.void,
    invalidateModels: () => Effect.void,
    known: () => Effect.succeed([]),
  })

const fakeEnvironment = (options: {
  readonly installed: ReadonlyArray<string>
  readonly commands: Readonly<Record<string, string>>
  readonly commandsThatNeverExit?: ReadonlyArray<string>
  readonly home: string
}) => {
  const spawned: Array<Spawned> = []
  const logs: Array<unknown> = []
  const hanging = new Set(options.commandsThatNeverExit ?? [])

  const { spawner } = FakeSpawner.make((call) => {
    spawned.push({ command: call.command, args: call.args, stdin: call.stdin })

    return hanging.has(call.line)
      ? { exitCode: Effect.never, all: "" }
      : { stdout: options.commands[call.line] ?? "", all: "" }
  })

  const registered = (assembled: typeof claudePlugin) =>
    Effect.gen(function* () {
      const plugin = yield* assembled
      const added: Array<HarnessTypes.HarnessDefinition> = []

      const editor: HarnessTypes.HarnessEditor = {
        add: (definition) => void added.push(definition),
        update: () => undefined,
      }

      const registration = { dispose: Effect.void }

      const ctx: Parameters<typeof plugin.effect>[0] = {
        options: {},
        failed: () => undefined,
        agent: { hook: () => Effect.succeed(registration), transform: () => Effect.succeed(registration) },
        tool: { hook: () => Effect.succeed(registration) },
        environment: { hook: () => Effect.succeed(registration) },
        runtime: { transform: () => Effect.succeed(registration) },
        harness: { transform: (edit) => Effect.sync(() => (edit(editor), registration)) },
        subscription: { report: () => Effect.void },
        event: { subscribe: () => Stream.never },
        generate: { decisions: () => Effect.die("unused") },
        session: {
          hook: () => Effect.succeed(registration),
          list: () => Effect.succeed([]),
          get: () => Effect.succeed(undefined),
          status: () => Effect.succeed(undefined),
          sentIn: () => Effect.succeed(0),
          workflowStatus: () => Effect.succeed(undefined),
          issuesOf: () => Effect.succeed(new Map()),
          keptByAutomation: () => Effect.succeed(new Set()),
          archive: () => Effect.void,
          send: () => Effect.void,
          stop: () => Effect.succeed(false),
        },
      }

      yield* plugin.effect(ctx)

      return added[0]!
    }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))

  const definitions = Effect.all([registered(claudePlugin), registered(piPlugin)]).pipe(
    Effect.map(([claudeDefinition, piDefinition]) => [claudeDefinition, piDefinition]),
  )

  const fakes = Subscriptions.testLayer.pipe(
    Layer.provideMerge(Layer.unwrap(Effect.map(definitions, harnessesLayer))),
    Layer.provideMerge(harnessLayer(options.installed)),
  )

  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide(fakes),
      Effect.provide(services),
      Effect.provide(Logger.layer([Logger.make((entry) => void logs.push(entry.message))])),
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ HOME: options.home, PI_CODING_AGENT_DIR: `${options.home}/.pi/agent` }),
        ),
      ),
    )

  return { spawned, logs, layer: fakes, provide }
}

const home = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem

  return yield* fs.makeTempDirectoryScoped({ prefix: "vibest-subs-" })
}).pipe(Effect.provide(services), Effect.orDie)

describe("subscription polls and the usage list over fake CLIs", () => {
  it.effect("Claude's login keeps the usage limits its sessions report, and Pi's its own", () =>
    Effect.gen(function* () {
      const dir = yield* home

      const commands = {
        "claude auth status --json": claudeStatus,
        "pi --list-models": ["provider model", "example-proxy m", "custom-proxy c", "anthropic a"].join("\n"),
        "pi auth check --provider example-proxy --json --no-refresh": JSON.stringify({
          status: "ready",
          authType: "api_key",
        }),
        "pi auth check --provider custom-proxy --json --no-refresh": JSON.stringify({
          status: "not_ready",
          provider: "custom-proxy",
          reason: "credentials_not_configured",
        }),
        "pi auth check --provider anthropic --json --no-refresh": JSON.stringify({
          status: "not_ready",
          provider: "anthropic",
          reason: "credentials_not_configured",
        }),
      }

      const fake = fakeEnvironment({
        installed: ["claude", "pi"],
        commands,
        home: dir,
      })

      const listed = yield* fake.provide(
        Effect.gen(function* () {
          const subs = yield* Subscriptions.Service
          yield* subs.report({
            harness: "claude",
            limits: [{ window: "5h", percent: 1, status: "available", resetAt: null }],
          })
          yield* subs.report({
            harness: "pi",
            provider: "example-proxy",
            limits: [{ window: "monthly", percent: 7, status: "available", resetAt: null }],
          })
          yield* subs.report({ harness: "nope", limits: [] })
          yield* subs.poll

          return yield* subs.list
        }),
      )

      assert.deepStrictEqual(
        listed.map((row) => [
          row.harness,
          row.provider,
          row.account.type,
          row.account.plan,
          row.error,
          row.limits[0]?.percent,
        ]),
        [
          ["claude", "", "subscription", "max", undefined, 1],
          ["pi", "anthropic", "none", undefined, undefined, undefined],
          ["pi", "custom-proxy", "none", undefined, undefined, undefined],
          ["pi", "example-proxy", "api_key", undefined, undefined, 7],
        ],
      )

      for (const spawn of fake.spawned) assert.strictEqual(spawn.stdin, "ignore", spawn.command)
      assert.deepStrictEqual(
        fake.spawned.map((spawn) => [spawn.command, ...spawn.args].join(" ")).sort(),
        Object.keys(commands).sort(),
      )
      const leaked = JSON.stringify({ listed, logs: fake.logs, spawned: fake.spawned })
      assert.notInclude(leaked, CLAUDE_SECRET)
      assert.notInclude(leaked, PI_SECRET)
      assert.notInclude(leaked, "a@b.c")
    }).pipe(Effect.provide(services)),
  )

  it.effect("limits last until their reset or until Claude is on no plan; a hung CLI keeps them", () =>
    Effect.gen(function* () {
      const dir = yield* home

      const fresh = fakeEnvironment({
        installed: ["claude"],
        home: dir,
        commands: { "claude auth status --json": claudeStatus },
      })

      const listed = yield* fresh.provide(
        Effect.gen(function* () {
          const subs = yield* Subscriptions.Service
          yield* subs.report({
            harness: "claude",
            limits: [
              { window: "5h", percent: 1, status: "available", resetAt: 5 },
              { window: "7d", percent: 2, status: "available", resetAt: 9 },
            ],
          })
          yield* subs.poll
          yield* TestClock.adjust(5)

          return yield* subs.list
        }),
      )

      assert.deepStrictEqual(
        listed.find((row) => row.harness === "claude")?.limits.map((limit) => limit.window),
        ["7d"],
      )
      assert.strictEqual(listed.find((row) => row.harness === "claude")?.error, undefined)
      assert.notInclude(JSON.stringify({ logs: fresh.logs, listed }), CLAUDE_SECRET)

      const keyed = fakeEnvironment({
        installed: ["claude"],
        home: dir,
        commands: { "claude auth status --json": JSON.stringify({ loggedIn: true, authMethod: "api_key" }) },
      })

      const dropped = yield* keyed.provide(
        Effect.gen(function* () {
          const subs = yield* Subscriptions.Service
          yield* subs.report({
            harness: "claude",
            limits: [{ window: "5h", percent: 9, status: "available", resetAt: null }],
          })
          yield* subs.poll

          return (yield* subs.list)[0]!
        }),
      )

      assert.strictEqual(dropped.account.type, "api_key")
      assert.deepStrictEqual(dropped.limits, [])

      const hung = fakeEnvironment({
        installed: ["claude"],
        home: dir,
        commands: {},
        commandsThatNeverExit: ["claude auth status --json"],
      })

      const row = yield* hung.provide(
        Effect.gen(function* () {
          const subs = yield* Subscriptions.Service
          yield* subs.report({
            harness: "claude",
            limits: [{ window: "5h", percent: 8, status: "available", resetAt: null }],
          })
          const pending = yield* Effect.forkChild(subs.poll)
          yield* TestClock.adjust("10 seconds")
          yield* Fiber.join(pending)

          return (yield* subs.list)[0]!
        }),
      )

      assert.strictEqual(row.error, "claude auth status failed")
      assert.strictEqual(row.limits[0]?.percent, 8)
    }).pipe(Effect.provide(services)),
  )

  const loggedOut = (dir: string) =>
    fakeEnvironment({
      installed: ["claude"],
      home: dir,
      commands: { "claude auth status --json": JSON.stringify({ loggedIn: false }) },
    })

  it.effect("a harness subscription that never answers is cut off after 30 s and the next harness is still read", () =>
    Effect.gen(function* () {
      const subs = yield* Subscriptions.Service
      const polling = yield* Effect.forkChild(subs.poll)
      yield* TestClock.adjust("30 seconds")
      yield* Fiber.join(polling)
      assert.deepStrictEqual(
        (yield* subs.list).map((row) => [row.harness, row.account.type]),
        [["pi", "none"]],
      )
    }).pipe(
      Effect.provide(
        Subscriptions.testLayer.pipe(
          Layer.provideMerge(
            harnessesLayer([
              { ...claude, subscription: () => Effect.never },
              { ...pi, subscription: () => Effect.succeed([{ provider: "", account: { type: "none" } }]) },
            ]),
          ),
          Layer.provideMerge(harnessLayer(["claude", "pi"])),
        ),
      ),
    ),
  )

  it.effect("while vibestd runs: one poll at start, then none over an idle hour", () =>
    Effect.gen(function* () {
      const fake = loggedOut(yield* home)
      yield* fake.provide(
        Effect.gen(function* () {
          yield* Layer.build(Subscriptions.layer.pipe(Layer.provide(fake.layer)))
          yield* TestClock.adjust("1 second")
          assert.strictEqual(fake.spawned.length, 1)
          yield* TestClock.adjust("1 hour")
          assert.strictEqual(fake.spawned.length, 1)
        }),
      )
    }),
  )

  it.effect("a read a minute after the last poll refreshes once in the background, shared by two readers at once", () =>
    Effect.gen(function* () {
      const fake = loggedOut(yield* home)
      yield* fake.provide(
        Effect.gen(function* () {
          const context = yield* Layer.build(Subscriptions.layer.pipe(Layer.provide(fake.layer)))
          const subs = Context.get(context, Subscriptions.Service)
          yield* TestClock.adjust("59 seconds")
          yield* subs.list
          assert.strictEqual(fake.spawned.length, 1)
          yield* TestClock.adjust("1 second")
          const [one, two] = yield* Effect.all([subs.list, subs.list], { concurrency: "unbounded" })
          yield* TestClock.adjust("1 second")
          assert.strictEqual(fake.spawned.length, 2)
          assert.deepStrictEqual(one, two)
          assert.strictEqual(one[0]?.account.type, "none")
          yield* subs.list
          assert.strictEqual(fake.spawned.length, 2)
        }),
      )
    }),
  )

  it.effect(
    "harnesses registered after vibestd starts: routing reads the snapshot without waiting, the usage list waits for the first poll that started",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(
          Subscriptions.layer.pipe(Layer.provideMerge(Harnesses.layer), Layer.provide(harnessLayer(["pi"]))),
        )

        const subs = Context.get(context, Subscriptions.Service)
        yield* Context.get(context, Harnesses.Service).transform((editor) =>
          editor.add({
            ...pi,
            subscription: () => Effect.as(Effect.sleep("50 millis"), [{ provider: "", account: { type: "none" } }]),
          }),
        )
        assert.deepStrictEqual(yield* subs.list, [])
        const reading = yield* Effect.forkChild(subs.read)
        yield* TestClock.adjust("50 millis")
        assert.deepStrictEqual(
          (yield* Fiber.join(reading)).map((row) => row.harness),
          ["pi"],
        )
      }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/nowhere" })))),
  )

  it.effect("a plugin report is what session.start.before receives", () =>
    Effect.gen(function* () {
      const limits = [{ window: "monthly", percent: 3, status: "limited" as const, resetAt: 9 }]
      let seen: unknown

      const plugin = Plugin.define({
        id: "see",
        effect: (ctx) =>
          Effect.gen(function* () {
            yield* ctx.subscription.report({ harness: "claude", provider: "example-proxy", limits })
            yield* ctx.session.hook("start.before", (event) =>
              Effect.sync(() => {
                seen = event.subscriptions
              }),
            )
          }),
      })

      const listed = yield* Effect.gen(function* () {
        const subs = yield* Subscriptions.Service
        const plugins = yield* makePlugins([{ source: "see", revision: "-", options: {}, plugin }])
        yield* plugins.start({
          directory: "/r",
          agent: "general",
          parentSessionId: undefined,
          prompt: "go",
          harness: "pi",
          provider: undefined,
          model: undefined,
          environmentId: testIdentity.id,
          runtime: undefined,
          parentRuntime: undefined,
          harnesses: [
            {
              harnessId: "pi",
              binary: "pi",
              status: { type: "available" as const },
              listing: { type: "pending" as const },
            },
          ],
        })

        return { seen, list: yield* subs.list }
      }).pipe(
        Effect.provide(subscriptionsLayer),
        Effect.provide(harnessesLayer()),
        Effect.provide(runtimesLayer),
        Effect.provide(agentsLayer),
        Effect.provide(memoryPluginHost),
        Effect.scoped,
      )

      assert.deepStrictEqual(listed.seen, listed.list)
      assert.deepStrictEqual(listed.list[0]?.limits, limits)
      assert.strictEqual(listed.list[0]?.provider, "example-proxy")
    }),
  )
})
