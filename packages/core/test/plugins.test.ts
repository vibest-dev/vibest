import { assert, describe, it } from "@effect/vitest"
import { Agents } from "@vibest/core/agent/registry"
import { harnessIdOf } from "@vibest/core/database/rows"
import { Builtins, makePlugins, PluginLoader, Plugins } from "@vibest/core/plugin"
import { Hooks } from "@vibest/core/plugin/hooks"
import { Concurrency } from "@vibest/core/runtime/concurrency"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { mainCheckout } from "@vibest/core/worktree"
import { Plugin as PromisePlugin, ToolRefused as PromiseToolRefused } from "@vibest/plugin"
import {
  SessionRefused as PluginRefused,
  Plugin,
  ToolRefused,
  type SessionStartBefore,
  type SessionToolExecuteBefore,
  type Registration,
} from "@vibest/plugin/effect"
import { isPublicEventType, type PublicDurableEvent } from "@vibest/schema/durable-event-manifest"
import { Layout } from "@vibest/schema/layout"
import { memoryPluginHost } from "@vibest/testkit/bun"
import { projectOf } from "@vibest/testkit/directory"
import { FakeRuntime } from "@vibest/testkit/fake-runtime"
import { runtimesLayer, subscriptionsLayer, harnessesLayer } from "@vibest/testkit/harnesses"
import { until, yieldToIo } from "@vibest/testkit/observe"
import * as Platform from "@vibest/testkit/platform"
import { makeRepository, testLayer, type TestOptions, type TestServices } from "@vibest/testkit/session"
import { Context, Effect, Fiber, FileSystem, Layer, Option, Path, type Scope, Stream } from "effect"
import { TestClock } from "effect/testing"

const spawnInput = (repo: string, extra: { harness?: "pi" | "claude"; model?: string; prompt?: string } = {}) =>
  Effect.map(projectOf(repo), (projectId) => ({
    machine: { id: "local" },
    agent: "general",
    root: repo,
    parentSessionId: "creator",
    projectId,
    name: "task",
    prompt: extra.prompt ?? "do it",
    runtime: "herdr",
    ...extra,
  }))

const hook = (id: string, callback: (e: SessionStartBefore) => Effect.Effect<void, PluginRefused>) =>
  Plugin.define({ id, effect: (ctx) => ctx.session.hook("start.before", callback) })

const write = (id: string, f: (e: SessionStartBefore) => Partial<SessionStartBefore> | void) =>
  hook(id, (e) => Effect.sync(() => void Object.assign(e, f(e))))

const HARNESS_MODELS = ["claude-haiku-5-5", "a", "b", "two", "after", "m"]

const test = <E>(name: string, program: Effect.Effect<void, E, TestServices | Scope.Scope>, options?: TestOptions) =>
  it.effect(name, () => program.pipe(Effect.provide(testLayer({ models: HARNESS_MODELS, ...options }))))

const sessionRowsAndRuntimeOpens = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const herdr = yield* FakeRuntime

  return { rows: (yield* sessionStore.listSessions()).length, starts: (yield* herdr.callsTo("open")).length }
})

describe("plugins: spawn hook", () => {
  test(
    "P5/P8: the event has the resolved root; writes reach the row and the launch args",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const nested = `${repo}/sub`
      yield* (yield* FileSystem.FileSystem).makeDirectory(nested)

      const s = yield* (yield* Session.Service).spawn(
        yield* spawnInput(yield* mainCheckout(nested), { prompt: "research: how does the cache work?" }),
      )

      assert.strictEqual(s.harness, "claude")
      assert.strictEqual(s.model, "claude-haiku-5-5")
      assert.deepStrictEqual(s.decidedBy, { harness: "route", model: "route" })
      const row = (yield* sessionStore.getSession(s.id))!
      assert.strictEqual(harnessIdOf(row), "claude")
      assert.strictEqual(row.process?.model ?? null, "claude-haiku-5-5")
      assert.deepStrictEqual(row.process?.routing?.decidedBy, {
        harness: "route",
        model: "route",
      })
      yield* until(herdr.callsTo("open"), (c) => c.length > 0)
      const args = (yield* herdr.callsTo("open"))[0]!.argv
      assert.include(args.join(" "), "--model claude-haiku-5-5")
    }),
    {
      plugins: [
        hook("route", (e) =>
          Effect.sync(() => {
            assert.strictEqual(e.project.endsWith("/sub"), false)

            if (e.prompt.startsWith("research:")) Object.assign(e, { harness: "claude", model: "claude-haiku-5-5" })
          }),
        ),
      ],
    },
  )

  const stuckHookEntered = { value: false }
  const pastUninterruptibleSleep = "1 minute"
  test(
    "P3: a hook stuck in an uninterruptible sleep times out and refuses the start",
    Effect.gen(function* () {
      const repo = yield* makeRepository

      const spawning = yield* Effect.forkChild(
        (yield* Session.Service).spawn(yield* spawnInput(repo, { harness: "pi" })),
      )

      yield* until(
        Effect.sync(() => stuckHookEntered.value),
        (x) => x,
      )
      yield* TestClock.adjust("5 seconds")
      const error = yield* Effect.flip(Fiber.join(spawning))
      assert.strictEqual(error._tag, "SessionRefused")
      assert.deepInclude(error, { plugin: "stuck", reason: "plugin stuck timed out after 5s" })
      assert.deepStrictEqual(yield* sessionRowsAndRuntimeOpens, { rows: 0, starts: 0 })
      yield* TestClock.adjust(pastUninterruptibleSleep)
    }),
    {
      plugins: [
        hook("stuck", () =>
          Effect.sync(() => (stuckHookEntered.value = true)).pipe(
            Effect.andThen(Effect.uninterruptible(Effect.sleep(pastUninterruptibleSleep))),
          ),
        ),
        write("after", () => assert.fail("must not run after a timeout")),
      ],
    },
  )

  test(
    "a plugin can rewrite the prompt the session receives",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const s = yield* (yield* Session.Service).spawn(yield* spawnInput(yield* makeRepository, { harness: "pi" }))
      assert.deepStrictEqual(s.trace.at(-1)!.changes, [
        { field: "prompt", from: "do it", to: "do it\n\nRun the tests first." },
      ])
      yield* until(herdr.callsTo("open"), (c) => c.length > 0)
      assert.include((yield* herdr.callsTo("open"))[0]!.argv.at(-1), "Run the tests first.")
    }),
    { plugins: [write("rules", (e) => ({ prompt: `${e.prompt}\n\nRun the tests first.` }))] },
  )

  test(
    "a JS plugin that returns undefined for the prompt or the machine changes neither; its other fields apply",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const s = yield* (yield* Session.Service).spawn(yield* spawnInput(yield* makeRepository, { harness: "pi" }))
      assert.deepStrictEqual(s.trace.at(-1)!.changes, [{ field: "model", to: "m" }])
      yield* until(herdr.callsTo("open"), (c) => c.length > 0)
      assert.include((yield* herdr.callsTo("open"))[0]!.argv.at(-1), "do it")
    }),
    {
      plugins: [
        hook("untyped", (e) =>
          Effect.sync(() => void Object.assign(e, { prompt: undefined, machine: undefined, model: "m" })),
        ),
      ],
    },
  )

  test(
    "P8/P14: an unknown harness written by a plugin is refused, naming it; one that unsets the harness leaves NoHarnessChosen",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const error = yield* Effect.flip((yield* Session.Service).spawn(yield* spawnInput(repo)))
      assert.strictEqual(error._tag, "HarnessUnavailable")
      assert.include(error.message, "vim")
      assert.include(error.message, "editor")
      assert.deepStrictEqual(yield* sessionRowsAndRuntimeOpens, { rows: 0, starts: 0 })
      const unset = yield* Effect.flip((yield* Session.Service).spawn(yield* spawnInput(repo, { prompt: "unset" })))
      assert.strictEqual(unset._tag, "NoHarnessChosen")
      assert.include(unset.message, "no harness to inherit")
    }),
    { plugins: [write("editor", (e) => ({ harness: e.prompt === "unset" ? undefined : "vim" }))] },
  )

  test(
    "P10/P12: setup failures are isolated; counters follow the runs",
    Effect.gen(function* () {
      const plugins = yield* Plugins.Service
      const listed = yield* plugins.list
      const byId = (id: string) => listed.filter((q) => q.id === id)
      assert.deepInclude(byId("vibest.runtime-choice")[0], { status: "active" })
      assert.deepInclude(byId("broken")[0], { id: "broken", status: "failed" })
      assert.include(byId("broken")[0]!.error, "setup boom")
      assert.deepInclude(byId("ok")[0], { id: "ok", status: "active", calls: 0 })
      assert.deepInclude(byId("ok")[1], { id: "ok", status: "failed", error: "Duplicate plugin ID: ok" })
      yield* (yield* Session.Service).spawn(yield* spawnInput(yield* makeRepository, { harness: "pi" }))
      assert.deepInclude(
        (yield* plugins.list).find((q) => q.id === "ok")!,
        { calls: 1, changed: 1, crashed: 0 },
      )
    }),
    {
      plugins: [
        Plugin.define({
          id: "broken",
          effect: (ctx) =>
            ctx.session
              .hook("start.before", () => Effect.sync(() => assert.fail("hook of a failed setup ran")))
              .pipe(Effect.andThen(Effect.die("setup boom"))),
        }),
        write("ok", () => ({ model: "m" })),
        write("ok", () => {}),
      ],
    },
  )

  const stale = (id: string, name: string) =>
    Plugin.define({
      id,
      effect: (ctx) =>
        ctx.session.hook(name as never, () => Effect.sync(() => assert.fail(`${name} ran as a startup hook`))),
    })

  test(
    "old and unknown hook names fail the plugin's setup instead of running at startup",
    Effect.gen(function* () {
      const s = yield* (yield* Session.Service).spawn(yield* spawnInput(yield* makeRepository, { harness: "pi" }))
      assert.deepStrictEqual(
        s.trace.map((t) => [t.plugin, t.outcome]),
        [
          ["vibest.agent", "ok"],
          ["vibest.runtime-choice", "ok"],
          ["current", "ok"],
        ],
      )
      assert.strictEqual(s.model, "m")
      const listed = yield* (yield* Plugins.Service).list
      assert.deepStrictEqual(
        listed.map((p) => [p.id, p.status]),
        [
          ["vibest.agent", "active"],
          ["vibest.guard", "active"],
          ["vibest.runtime-choice", "active"],
          ["session", "failed"],
          ["worker", "failed"],
          ["typo", "failed"],
          ["proto", "failed"],
          ["current", "active"],
        ],
      )
      const supported = "session.start.before, session.tool.execute.before"
      assert.include(listed[3]!.error, `unsupported hook "session.session.spawn"; supported: ${supported}`)
      assert.include(listed[4]!.error, `unsupported hook "session.worker.spawn"`)
      assert.include(listed[5]!.error, `unsupported hook "session.session.start"`)
      assert.include(listed[6]!.error, `unsupported hook "session.toString"`)
    }),
    {
      plugins: [
        stale("session", "session.spawn"),
        stale("worker", "worker.spawn"),
        stale("typo", "session.start"),
        stale("proto", "toString"),
        write("current", () => ({ model: "m" })),
      ],
    },
  )

  it.effect("P10: a setup that never returns times out without blocking the others", () =>
    Effect.gen(function* () {
      const building = yield* Effect.forkChild(
        makePlugins([
          {
            source: "hang",
            revision: "-",
            options: {},
            plugin: Plugin.define({ id: "hang", effect: () => Effect.never }),
          },
          { source: "ok", revision: "-", options: {}, plugin: write("ok", () => {}) },
        ]),
      )

      yield* TestClock.adjust("5 seconds")
      const plugins = yield* Fiber.join(building)
      assert.deepStrictEqual(
        (yield* plugins.list).map((p) => [p.id, p.status, p.error]),
        [
          ["hang", "failed", "setup timed out"],
          ["ok", "active", undefined],
        ],
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(subscriptionsLayer),
      Effect.provide(harnessesLayer()),
      Effect.provide(runtimesLayer),
      Effect.provide(Agents.layer),
      Effect.provide(memoryPluginHost),
    ),
  )

  it.effect("a Promise setup that never resolves is torn down within the one setup timeout", () =>
    Effect.gen(function* () {
      const building = yield* Effect.forkChild(
        makePlugins([
          {
            source: "pro",
            revision: "-",
            options: {},
            plugin: PromisePlugin.define({ id: "pro", setup: () => new Promise(() => {}) }),
          },
        ]),
      )

      yield* TestClock.adjust("5 seconds")
      const joined = yield* Effect.forkChild(Fiber.join(building).pipe(Effect.timeoutOption("4 seconds")))
      yield* TestClock.adjust("4 seconds")
      const plugins = yield* Fiber.join(joined)
      assert.isTrue(Option.isSome(plugins), "the setup's teardown waited past the setup timeout")
      assert.deepStrictEqual(
        (yield* Option.getOrThrow(plugins).list).map((p) => [p.id, p.status, p.error]),
        [["pro", "failed", "setup timed out"]],
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(subscriptionsLayer),
      Effect.provide(harnessesLayer()),
      Effect.provide(runtimesLayer),
      Effect.provide(Agents.layer),
      Effect.provide(memoryPluginHost),
    ),
  )

  it.effect(
    "an agent hook's dispose stops its callback before the scope closes, a second dispose does nothing, and a running dispatch keeps its snapshot",
    () =>
      Effect.gen(function* () {
        const calls: Array<string> = []
        const registrations: Record<string, Registration> = {}

        const recorder = (id: string, after: () => Effect.Effect<void> = () => Effect.void) =>
          Plugin.define({
            id,
            effect: (ctx) =>
              ctx.session
                .hook("start.before", () => Effect.sync(() => calls.push(id)).pipe(Effect.andThen(after())))
                .pipe(Effect.map((registration) => void (registrations[id] = registration))),
          })

        const plugins = yield* makePlugins([
          { source: "a", revision: "-", options: {}, plugin: recorder("a", () => registrations.b!.dispose) },
          { source: "b", revision: "-", options: {}, plugin: recorder("b") },
        ])

        yield* plugins.start(event)
        assert.deepStrictEqual(calls, ["a", "b"])
        yield* plugins.start(event)
        assert.deepStrictEqual(calls, ["a", "b", "a"])
        yield* registrations.a!.dispose
        yield* registrations.a!.dispose
        yield* registrations.b!.dispose
        yield* plugins.start(event)
        assert.deepStrictEqual(calls, ["a", "b", "a"])
        assert.deepStrictEqual(
          (yield* plugins.list).map((p) => [p.id, p.status, p.calls]),
          [
            ["a", "active", 2],
            ["b", "active", 1],
          ],
        )
      }).pipe(
        Effect.scoped,
        Effect.provide(subscriptionsLayer),
        Effect.provide(harnessesLayer()),
        Effect.provide(runtimesLayer),
        Effect.provide(Agents.layer),
        Effect.provide(memoryPluginHost),
      ),
  )
})

const packageHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* fs.makeTempDirectoryScoped({ directory: import.meta.dirname, prefix: ".tmp-" })
  yield* fs.makeDirectory(path.join(dir, "plugins"))

  return dir
})

const source = (id: string, model: string) => `import { Plugin } from "@vibest/plugin/effect"
import { Effect } from "effect"
export default Plugin.define({ id: ${JSON.stringify(id)}, effect: (ctx) => ctx.session.hook("start.before", (e) => Effect.sync(() => { e.model = ${JSON.stringify(model)} })) })
`

const loaded = (dir: string) =>
  Plugins.layer.pipe(
    Layer.provide(Layer.succeed(PluginLoader, { ...Platform.makePluginLoader(), prepare: Effect.void })),
    Layer.provide(Layer.succeed(Builtins, [])),
    Layer.provide(subscriptionsLayer),
    Layer.provide(harnessesLayer()),
    Layer.provide(Layer.effect(Layout, Layout.make(dir))),
    Layer.provide(runtimesLayer),
    Layer.provide(Agents.layer),
    Layer.provide(memoryPluginHost),
    Layer.provide(Hooks.layer),
    Layer.provide(Concurrency.layer),
    Layer.build,
    Effect.map(Context.get(Plugins.Service)),
  )

const settledAfterLoad = (dir: string) =>
  loaded(dir).pipe(Effect.tap((plugins) => until(plugins.settled, (activated) => activated)))

const event = {
  project: "/r",
  agent: "general",
  parentSessionId: undefined,
  prompt: "p",
  harness: undefined,
  provider: undefined,
  model: undefined,
  machine: { id: "local" },
  runtime: undefined,
  parentRuntime: undefined,
  machines: [],
  harnesses: [
    { harness: "pi", available: true },
    { harness: "claude", available: true },
    { harness: "cursor", available: true },
  ],
}

const loadingFixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* packageHome
  const plugins = path.join(dir, "plugins")
  yield* fs.writeFileString(path.join(plugins, "b.ts"), source("b", "from-b"))
  yield* fs.writeFileString(path.join(plugins, "a.ts"), source("a", "from-a"))
  yield* fs.writeFileString(path.join(plugins, "a.d.ts"), "export {}")
  yield* fs.writeFileString(path.join(plugins, ".hidden.ts"), source("hidden", "from-hidden"))
  yield* fs.writeFileString(path.join(plugins, "notes.md"), "not a plugin")
  yield* fs.makeDirectory(path.join(plugins, "empty"))
  yield* fs.makeDirectory(path.join(plugins, "node_modules"))
  yield* fs.writeFileString(path.join(plugins, "broken.ts"), "export default 42\n")

  for (const name of ["x", "y"]) {
    yield* fs.makeDirectory(path.join(dir, name))
    yield* fs.writeFileString(path.join(dir, name, "index.ts"), source(name, `from-${name}`))
  }

  yield* fs.writeFileString(path.join(dir, "a-file.ts"), source("f", "from-f"))

  const config = (entries: ReadonlyArray<unknown>) =>
    fs.writeFileString(
      path.join(dir, "vibest.json"),
      `// comments are fine\n{ "plugins": ${JSON.stringify(entries)}, }\n`,
    )

  return { dir, plugins, path, config }
})

const LOADING_TIMEOUT = 120_000

describe("plugins: loading", () => {
  it.live(
    "P1: plugins/ first in path order, then vibest.json in its order (a file entry loads); -x removes",
    () =>
      Effect.gen(function* () {
        const { dir, plugins, path, config } = yield* loadingFixture
        yield* config(["./x", "./y", "-b", "vibest-plugin-npm@1.0.0", "./a-file.ts"])
        const first = yield* settledAfterLoad(dir)
        assert.deepStrictEqual(
          (yield* first.list).map((p) => [p.id, p.status]),
          [
            ["a", "active"],
            [path.join(plugins, "broken.ts"), "failed"],
            ["x", "active"],
            ["y", "active"],
            ["vibest-plugin-npm@1.0.0", "failed"],
            ["f", "active"],
          ],
        )
        const listed = yield* first.list
        assert.include(listed.find((p) => p.id.endsWith("broken.ts"))!.error, "Plugin.define")
        assert.include(listed.find((p) => p.id.startsWith("vibest-plugin-npm"))!.error, "not supported yet")
        assert.match(listed.find((p) => p.id === "a")!.revision, /^[0-9a-f]{12}$/)
        assert.strictEqual((yield* first.start(event)).model, "from-f")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    LOADING_TIMEOUT,
  )

  it.live(
    "P1: a bad config entry fails visibly and loads nothing",
    () =>
      Effect.gen(function* () {
        const { dir, config } = yield* loadingFixture
        yield* config(["./x", "file://["])
        const invalid = yield* settledAfterLoad(dir)
        assert.deepStrictEqual(
          (yield* invalid.list).map((p) => p.id),
          [],
        )
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    LOADING_TIMEOUT,
  )

  it.live(
    "P1: -* removes every earlier plugin and the later entries load in their order",
    () =>
      Effect.gen(function* () {
        const { dir, config } = yield* loadingFixture
        yield* config(["-*", "./y", "./x"])
        const second = yield* settledAfterLoad(dir)
        assert.deepStrictEqual(
          (yield* second.list).map((p) => p.id),
          ["y", "x"],
        )
        assert.strictEqual((yield* second.start(event)).model, "from-x")
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
    LOADING_TIMEOUT,
  )
})

const held: Array<PublicDurableEvent> = []
const { promise: gate, resolve: release } = Promise.withResolvers<void>()

const watcher = Plugin.define({
  id: "watcher",
  effect: (ctx) =>
    ctx.event.subscribe().pipe(
      Stream.runForEach((event) =>
        Effect.promise(() => gate).pipe(Effect.andThen(Effect.sync(() => void held.push(event)))),
      ),
      Effect.forkScoped,
      Effect.asVoid,
    ),
})

describe("plugins: event.subscribe", () => {
  test(
    "a consumer that holds up its events does not hold up the commits, and gets every event in order once it goes on",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const sessions = yield* Session.Service
      yield* yieldToIo
      yield* sessions.spawn(yield* spawnInput(repo, { harness: "pi" }))
      const second = yield* sessions.spawn(yield* spawnInput(repo, { harness: "pi" }))
      assert.deepStrictEqual(held, [])
      release()
      yield* until(
        Effect.sync(() => held),
        (events) =>
          events.some(
            (event) => event.durable.aggregateId === second.id && event.type === "session.execution.allocated",
          ),
      )

      assert.isTrue(held.every((event) => isPublicEventType(event.type)))

      for (const aggregate of new Set(held.map((event) => event.durable.aggregateId))) {
        const seqs = held.flatMap((event) => (event.durable.aggregateId === aggregate ? [event.durable.seq] : []))
        assert.isTrue(seqs.every((seq, i) => i === 0 || seq > seqs[i - 1]!))
      }

      assert.isTrue(held.some((event) => event.durable.aggregateId === second.id && event.type === "session.created"))
    }),
    { plugins: [watcher] },
  )
})

describe("plugins: tool.execute.before hook", () => {
  const sampleEvent: SessionToolExecuteBefore = {
    session: { id: "s1", agent: "general", project: "p1", projectDir: "/tmp/projects/p1", directory: "/tmp/work" },
    tool: "Bash",
    input: { command: "echo hi" },
    cwd: "/tmp/work",
  }

  test(
    "Effect and Promise tool.execute.before hooks run in load order, receive frozen events, refuse with ToolRefused, and ignore crashes",
    Effect.gen(function* () {
      const plugins = yield* Plugins.Service

      const crasher = yield* plugins.guard({ ...sampleEvent, tool: "Read", input: { file_path: "/a" } })
      assert.isUndefined(crasher)

      const effectRefused = yield* plugins.guard({ ...sampleEvent, tool: "Write", input: { file_path: "/blocked" } })
      assert.strictEqual(effectRefused, "effect blocked")

      const promiseRefused = yield* plugins.guard({ ...sampleEvent, tool: "Bash", input: { command: "danger" } })
      assert.strictEqual(promiseRefused, "promise blocked")

      const listed = yield* plugins.list
      assert.deepInclude(
        listed.find((p) => p.id === "crasher"),
        { calls: 3, crashed: 3, refused: 0 },
      )
      assert.deepInclude(
        listed.find((p) => p.id === "effect-tool"),
        { calls: 3, refused: 1 },
      )
      assert.deepInclude(
        listed.find((p) => p.id === "promise-tool"),
        { calls: 2, refused: 1 },
      )
    }),
    {
      plugins: [
        Plugin.define({
          id: "crasher",
          effect: (ctx) => ctx.session.hook("tool.execute.before", () => Effect.die("boom")),
        }),
        Plugin.define({
          id: "effect-tool",
          effect: (ctx) =>
            ctx.session.hook("tool.execute.before", (event) => {
              assert.isTrue(Object.isFrozen(event))
              assert.isTrue(Object.isFrozen(event.session))
              assert.isTrue(Object.isFrozen(event.input))

              return event.tool === "Write" && event.input.file_path === "/blocked"
                ? Effect.fail(new ToolRefused({ reason: "effect blocked" }))
                : Effect.void
            }),
        }),
        PromisePlugin.define({
          id: "promise-tool",
          setup: async (ctx) => {
            await ctx.session.hook("tool.execute.before", async (event) => {
              if (event.tool === "Bash" && event.input.command === "danger")
                throw new PromiseToolRefused({ reason: "promise blocked" })
            })
          },
        }) as never,
      ],
    },
  )

  const toolTimeoutEntered = { value: false }
  const pastToolSleep = "1 minute"

  test(
    "a tool.execute.before hook that times out is logged, counted, and skipped so later hooks still run",
    Effect.gen(function* () {
      const plugins = yield* Plugins.Service

      const checking = yield* Effect.forkChild(
        plugins.guard({ ...sampleEvent, tool: "Write", input: { file_path: "/after-timeout" } }),
      )

      yield* until(
        Effect.sync(() => toolTimeoutEntered.value),
        (x) => x,
      )
      yield* TestClock.adjust("5 seconds")
      const refused = yield* Fiber.join(checking)
      assert.strictEqual(refused, "after timeout refused")

      const listed = yield* plugins.list
      assert.deepInclude(
        listed.find((p) => p.id === "slow-tool"),
        { calls: 1, timedOut: 1, refused: 0 },
      )
      assert.deepInclude(
        listed.find((p) => p.id === "after-slow"),
        { calls: 1, timedOut: 0, refused: 1 },
      )
      yield* TestClock.adjust(pastToolSleep)
    }),
    {
      plugins: [
        Plugin.define({
          id: "slow-tool",
          effect: (ctx) =>
            ctx.session.hook("tool.execute.before", () =>
              Effect.sync(() => (toolTimeoutEntered.value = true)).pipe(
                Effect.andThen(Effect.uninterruptible(Effect.sleep(pastToolSleep))),
              ),
            ),
        }),
        Plugin.define({
          id: "after-slow",
          effect: (ctx) =>
            ctx.session.hook("tool.execute.before", () =>
              Effect.fail(new ToolRefused({ reason: "after timeout refused" })),
            ),
        }),
      ],
    },
  )

  test(
    "tool.execute.before refuses fail-closed when plugin activation does not settle within the activation wait",
    Effect.gen(function* () {
      const plugins = yield* Plugins.Service
      const checking = yield* Effect.forkChild(plugins.guard(sampleEvent))
      yield* TestClock.adjust("10 seconds")
      const refused = yield* Fiber.join(checking)
      assert.include(refused ?? "", "plugins are still activating")
      assert.include(refused ?? "", "hanging-setup")
      yield* TestClock.adjust(pastToolSleep)
    }),
    {
      activateLate: true,
      pluginTimeout: "20 seconds",
      plugins: [
        Plugin.define({
          id: "hanging-setup",
          effect: () => Effect.uninterruptible(Effect.sleep(pastToolSleep)),
        }),
      ],
    },
  )
})
