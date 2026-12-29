import { assert, describe, it } from "@effect/vitest"
import { agentsLayer } from "@vibest/cli/fakes/agents"
import { memoryPluginHost } from "@vibest/cli/fakes/plugin-host"
import { makePlugins, PluginHost, testLayer, type TestOptions, type TestServices } from "@vibest/cli/fakes/session"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { makePluginLoader } from "@vibest/cli/vibestd/plugin-loader.bun"
import { harnessIdOf } from "@vibest/core/database/rows"
import { projectOf } from "@vibest/core/fakes/directory"
import { runtimesLayer, subscriptionsLayer, harnessesLayer } from "@vibest/core/fakes/harnesses"
import { until, yieldToIo } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { type Candidate, PluginLoader, Plugins } from "@vibest/core/plugin"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { mainCheckout } from "@vibest/core/worktree"
import { Plugin as PromisePlugin, ToolRefused as PromiseToolRefused } from "@vibest/plugin"
import {
  SessionRefused as PluginRefused,
  Plugin,
  SessionSendFailed,
  SessionStopFailed,
  ToolRefused,
  type SessionStartBefore,
  type ToolExecuteBefore,
  type Registration,
} from "@vibest/plugin/builtin"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { toBuiltin } from "@vibest/plugin/public/adapter"
import { Session as PublicSession } from "@vibest/schema"
import { isPublicEventType, type PublicDurableEvent } from "@vibest/schema/durable-event-manifest"
import { Deferred, Effect, Exit, Fiber, FileSystem, Layer, Option, Path, Result, type Scope, Stream } from "effect"
import { TestClock } from "effect/testing"

import { candidate, event, supervise } from "./plugin-host.ts"

const runInput = (repo: string, extra: { harness?: "pi" | "claude"; model?: string; prompt?: string } = {}) =>
  Effect.map(projectOf(repo), (projectId) => ({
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

const pastUninterruptibleSleep = "1 minute"

const candidates = (list: ReadonlyArray<Candidate["plugin"]>) =>
  list.map((plugin, i) => candidate(`s${i}`, "-", plugin))

type HostServices =
  | Scope.Scope
  | Layer.Success<typeof subscriptionsLayer>
  | Layer.Success<ReturnType<typeof harnessesLayer>>
  | Layer.Success<typeof runtimesLayer>
  | Layer.Success<typeof agentsLayer>
  | Layer.Success<typeof memoryPluginHost>

const onHost = <E>(name: string, program: () => Effect.Effect<void, E, HostServices>) =>
  it.effect(name, () =>
    program().pipe(
      Effect.scoped,
      Effect.provide(subscriptionsLayer),
      Effect.provide(harnessesLayer()),
      Effect.provide(runtimesLayer),
      Effect.provide(agentsLayer),
      Effect.provide(memoryPluginHost),
    ),
  )

describe("plugins: start hook", () => {
  test(
    "P5/P8: the event has the resolved root; writes reach the row and the launch args",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const sessionStore = yield* SessionStore.Service
      const herdr = yield* FakeRuntime
      const nested = `${repo}/sub`
      yield* (yield* FileSystem.FileSystem).makeDirectory(nested)

      const s = yield* (yield* Session.Service).run(
        yield* runInput(yield* mainCheckout(nested), { prompt: "research: how does the cache work?" }),
      )

      assert.strictEqual(s.harness, "claude")
      assert.strictEqual(s.model, "claude-haiku-5-5")
      assert.deepStrictEqual(s.decisions, { harness: "plugin:route", model: "plugin:route", prompt: "plugin:route" })
      const row = (yield* sessionStore.getSession(s.sessionId))!
      assert.strictEqual(harnessIdOf(row), "claude")
      assert.strictEqual(row.process?.model ?? null, "claude-haiku-5-5")
      assert.deepStrictEqual(row.process?.routing?.decisions, s.decisions)
      yield* until(herdr.callsTo("open"), (c) => c.length > 0)
      const args = (yield* herdr.callsTo("open"))[0]!.argv
      assert.include(args.join(" "), "--model claude-haiku-5-5")
      assert.include(args.at(-1), "Cite sources.")
      assert.deepStrictEqual(
        s.trace.map((t) => [t.plugin, t.outcome]),
        [
          ["vibest.runtime-choice", "ok"],
          ["route", "ok"],
        ],
      )
    }),
    {
      plugins: [
        hook("route", (e) =>
          Effect.sync(() => {
            assert.strictEqual(e.directory.endsWith("/sub"), false)

            if (e.prompt.startsWith("research:"))
              Object.assign(e, { harness: "claude", model: "claude-haiku-5-5", prompt: `${e.prompt} Cite sources.` })
          }),
        ),
      ],
    },
  )

  test(
    "an agent the caller named is final: session.agent.choose is not asked, and it chooses only when none is named",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const sessionStore = yield* SessionStore.Service
      const named = yield* (yield* Session.Service).run(yield* runInput(repo, { harness: "pi" }))

      const chosen = yield* (yield* Session.Service).run({
        ...(yield* runInput(repo, { harness: "pi" })),
        agent: undefined,
      })

      assert.strictEqual((yield* sessionStore.getSession(named.sessionId))?.agent, "general")
      assert.strictEqual((yield* sessionStore.getSession(chosen.sessionId))?.agent, "coordinator")
    }),
    {
      plugins: [
        Plugin.define({
          id: "override",
          effect: (ctx) =>
            ctx.agent.hook("experimental.choose.before", (e) => Effect.sync(() => void (e.agent = "coordinator"))),
        }),
      ],
    },
  )

  test(
    "a start a plugin refuses makes no session row and opens no terminal",
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        (yield* Session.Service).run(yield* runInput(yield* makeRepository, { harness: "pi" })),
      )

      assert.strictEqual(error._tag, "SessionRefused")
      assert.deepInclude(error, { plugin: "no", reason: "not today" })
      assert.deepStrictEqual(yield* sessionRowsAndRuntimeOpens, { rows: 0, starts: 0 })
    }),
    { plugins: [hook("no", () => Effect.fail(new PluginRefused({ reason: "not today" })))] },
  )

  test(
    "P8/P14: an unknown harness written by a plugin is refused, naming it; one that unsets the harness leaves NoHarnessChosen",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const error = yield* Effect.flip((yield* Session.Service).run(yield* runInput(repo)))
      assert.strictEqual(error._tag, "HarnessUnavailable")
      assert.include(error.message, "vim")
      assert.include(error.message, "editor")
      assert.deepStrictEqual(yield* sessionRowsAndRuntimeOpens, { rows: 0, starts: 0 })
      const unset = yield* Effect.flip((yield* Session.Service).run(yield* runInput(repo, { prompt: "unset" })))
      assert.strictEqual(unset._tag, "NoHarnessChosen")
      assert.include(unset.message, "no harness to inherit")
    }),
    {
      plugins: [write("editor", (e) => ({ harness: e.prompt === "unset" ? undefined : "vim" }))],
      missingBinary: ["claude"],
    },
  )

  onHost(
    "P3: a hook stuck in an uninterruptible sleep times out and refuses the start; the hooks after it do not run",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>()
        const ran: Array<string> = []

        const plugins = yield* makePlugins(
          candidates([
            hook("stuck", () =>
              Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Effect.uninterruptible(Effect.sleep(pastUninterruptibleSleep))),
              ),
            ),
            write("after", () => void ran.push("after")),
          ]),
        )

        const starting = yield* Effect.forkChild(plugins.start(event))
        yield* Deferred.await(entered)
        yield* TestClock.adjust("5 seconds")
        const started = yield* Effect.exit(Fiber.join(starting))
        yield* TestClock.adjust(pastUninterruptibleSleep)
        assert.isTrue(Exit.isFailure(started), "a timed-out hook let the start through")
        const refused = yield* Effect.flip(started)
        assert.strictEqual(refused._tag, "SessionRefused")
        assert.deepInclude(refused, {
          plugin: "stuck",
          reason: "plugin stuck timed out after 5s",
        })
        assert.deepStrictEqual(ran, [])
      }),
  )

  onHost(
    "a plugin can rewrite the prompt; a JS plugin that returns undefined for the prompt or environment ID changes neither",
    () =>
      Effect.gen(function* () {
        const rules = yield* (yield* makePlugins(
          candidates([write("rules", (e) => ({ prompt: `${e.prompt}\n\nRun the tests first.` }))]),
        )).start(event)

        assert.strictEqual(rules.prompt, "p\n\nRun the tests first.")
        assert.deepStrictEqual(rules.trace.at(-1)!.changes, [
          { field: "prompt", from: "p", to: "p\n\nRun the tests first." },
        ])

        const untyped = yield* (yield* makePlugins(
          candidates([
            hook("untyped", (e) =>
              Effect.sync(() => void Object.assign(e, { prompt: undefined, environmentId: undefined, model: "m" })),
            ),
          ]),
        )).start(event)

        assert.deepInclude(untyped, { prompt: "p", environmentId: event.environmentId, model: "m" })
        assert.deepStrictEqual(untyped.trace.at(-1)!.changes, [{ field: "model", to: "m" }])
      }),
  )

  onHost("P10/P12: setup failures are isolated; counters follow the runs", () =>
    Effect.gen(function* () {
      const plugins = yield* makePlugins(
        candidates([
          Plugin.define({
            id: "broken",
            effect: (ctx) =>
              ctx.session
                .hook("start.before", () => Effect.sync(() => assert.fail("hook of a failed setup ran")))
                .pipe(Effect.andThen(Effect.die("setup boom"))),
          }),
          write("ok", () => ({ model: "m" })),
          write("ok", () => {}),
        ]),
      )

      const listed = yield* plugins.list
      assert.deepInclude(listed[0], { pluginId: "broken", status: "failed" })
      assert.include(listed[0]!.error, "setup boom")
      assert.deepInclude(listed[1], { pluginId: "ok", status: "active", calls: 0 })
      assert.deepInclude(listed[2], { pluginId: "ok", status: "failed", error: "Duplicate plugin ID: ok" })
      assert.deepStrictEqual(
        (yield* plugins.start(event)).trace.map((t) => [t.plugin, t.outcome]),
        [["ok", "ok"]],
      )
      assert.deepInclude((yield* plugins.list)[1], { calls: 1, changed: 1, crashed: 0 })
    }),
  )

  const stale = (id: string, name: string) =>
    Plugin.define({
      id,
      effect: (ctx) => ctx.session.hook(name as never, () => Effect.void),
    })

  onHost("old and unknown hook names fail the plugin's setup instead of running at startup", () =>
    Effect.gen(function* () {
      const plugins = yield* makePlugins(
        candidates([
          stale("session", "session.launch"),
          stale("worker", "worker.launch"),
          stale("typo", "session.start"),
          stale("proto", "toString"),
          write("current", () => ({ model: "m" })),
        ]),
      )

      const decision = yield* plugins.start(event)
      assert.deepStrictEqual(
        decision.trace.map((t) => [t.plugin, t.outcome]),
        [["current", "ok"]],
      )
      assert.strictEqual(decision.model, "m")
      const listed = yield* plugins.list
      assert.deepStrictEqual(
        listed.map((p) => [p.pluginId, p.status]),
        [
          ["session", "failed"],
          ["worker", "failed"],
          ["typo", "failed"],
          ["proto", "failed"],
          ["current", "active"],
        ],
      )

      const supported =
        'session.hook("start.before"), agent.hook("experimental.choose.before"), tool.hook("experimental.execute.before"), environment.hook("connect.after"), environment.hook("remove.after")'

      assert.include(listed[0]!.error, `unsupported hook session.hook("session.launch"); supported: ${supported}`)
      assert.include(listed[1]!.error, `unsupported hook session.hook("worker.launch")`)
      assert.include(listed[2]!.error, `unsupported hook session.hook("session.start")`)
      assert.include(listed[3]!.error, `unsupported hook session.hook("toString")`)
    }),
  )

  onHost("P10: a setup that never returns times out without blocking the others", () =>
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
        (yield* plugins.list).map((p) => [p.pluginId, p.status, p.error]),
        [
          ["hang", "failed", "setup timed out"],
          ["ok", "active", undefined],
        ],
      )
    }),
  )

  onHost("a Promise setup that never resolves is torn down within the one setup timeout", () =>
    Effect.gen(function* () {
      const building = yield* Effect.forkChild(
        makePlugins([
          {
            source: "pro",
            revision: "-",
            options: {},
            plugin: toBuiltin(PromisePlugin.define({ id: "pro", setup: () => new Promise(() => {}) })),
          },
        ]),
      )

      yield* TestClock.adjust("5 seconds")
      const joined = yield* Effect.forkChild(Fiber.join(building).pipe(Effect.timeoutOption("4 seconds")))
      yield* TestClock.adjust("4 seconds")
      const plugins = yield* Fiber.join(joined)
      assert.isTrue(Option.isSome(plugins), "the setup's teardown waited past the setup timeout")
      assert.deepStrictEqual(
        (yield* Option.getOrThrow(plugins).list).map((p) => [p.pluginId, p.status, p.error]),
        [["pro", "failed", "setup timed out"]],
      )
    }),
  )

  onHost(
    "an Effect form returning a Promise and a Promise setup that never settles fail by name without blocking the others",
    () =>
      Effect.gen(function* () {
        const async: PromisePlugin.Plugin = { id: "async", effect: () => Effect.void }
        Reflect.set(async, "effect", async () => ({}))

        const building = yield* Effect.forkChild(
          makePlugins([
            { source: "async", revision: "-", options: {}, plugin: toBuiltin(async) },
            {
              source: "hang",
              revision: "-",
              options: {},
              plugin: toBuiltin(PromisePlugin.define({ id: "hang", setup: () => new Promise(() => {}) })),
            },
            {
              source: "fine",
              revision: "-",
              options: {},
              plugin: toBuiltin(PromisePlugin.define({ id: "fine", setup: () => undefined })),
            },
          ]),
        )

        yield* TestClock.adjust("10 seconds")
        const plugins = yield* Fiber.join(building)
        const listed = (yield* plugins.list).map((p) => [p.pluginId, p.status, p.error?.split(":")[0]])

        assert.deepStrictEqual(listed, [
          ["async", "failed", "effect must return an Effect"],
          ["hang", "failed", "setup timed out"],
          ["fine", "active", undefined],
        ])
      }),
  )

  onHost(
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
          (yield* plugins.list).map((p) => [p.pluginId, p.status, p.calls]),
          [
            ["a", "active", 2],
            ["b", "active", 1],
          ],
        )
      }),
  )
})

const packageHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* fs.makeTempDirectoryScoped({ directory: import.meta.dirname, prefix: ".tmp-" })
  yield* fs.makeDirectory(path.join(dir, "plugins"))

  return dir
})

const source = (id: string, model: string) => `import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
export default Plugin.define({ id: ${JSON.stringify(id)}, effect: (ctx) => ctx.session.hook("start.before", (e) => Effect.sync(() => { e.model = ${JSON.stringify(model)} })) })
`

const loaded = (dir: string) =>
  supervise(dir, Layer.succeed(PluginLoader, { ...makePluginLoader(), prepare: Effect.void, builtin: () => true }), [])

const settledAfterLoad = (dir: string) =>
  loaded(dir).pipe(Effect.tap((plugins) => until(plugins.settled, (activated) => activated)))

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
  yield* fs.writeFileString(
    path.join(plugins, "both.ts"),
    'export default { id: "both", effect: () => {}, setup: () => {} }\n',
  )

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
          (yield* first.list).map((p) => [p.pluginId, p.status]),
          [
            ["a", "active"],
            [path.join(plugins, "both.ts"), "failed"],
            [path.join(plugins, "broken.ts"), "failed"],
            ["x", "active"],
            ["y", "active"],
            ["f", "active"],
          ],
        )
        const listed = yield* first.list
        assert.include(listed.find((p) => p.pluginId.endsWith("broken.ts"))!.error, "Plugin.define")
        assert.include(listed.find((p) => p.pluginId.endsWith("both.ts"))!.error, "Plugin.define")
        assert.ok(
          (yield* first.configProblems).some(
            (problem) => problem.includes("vibest-plugin-npm@1.0.0") && problem.includes("npm plugins are not loaded"),
          ),
        )
        assert.match(listed.find((p) => p.pluginId === "a")!.revision, /^[0-9a-f]{12}$/)
        assert.strictEqual((yield* first.start(event)).model, "from-f")
      }).pipe(Effect.scoped, Effect.provide(services)),
    LOADING_TIMEOUT,
  )

  it.live(
    "P1: one bad plugins entry is reported and the others still load",
    () =>
      Effect.gen(function* () {
        const { dir, config } = yield* loadingFixture
        yield* config(["./x", "file://[", { package: "./y" }])
        const invalid = yield* settledAfterLoad(dir)
        const ids = (yield* invalid.list).map((p) => p.pluginId)
        assert.include(ids, "x")
        assert.notInclude(ids, "y")
        const problems = yield* invalid.configProblems
        assert.ok(problems.some((problem) => problem.includes("file://[")))
        assert.ok(problems.some((problem) => problem.includes('rename that key to "plugin"')))
      }).pipe(Effect.scoped, Effect.provide(services)),
    LOADING_TIMEOUT,
  )

  it.live(
    "an unreadable vibest.json keeps the plugins it last read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const { dir, plugins, path, config } = yield* loadingFixture
        yield* config(["./x"])
        const running = yield* settledAfterLoad(dir)
        assert.include(
          (yield* running.list).map((plugin) => plugin.pluginId),
          "x",
        )
        const file = path.join(dir, "vibest.json")
        const unreadable = path.join(dir, "unreadable")
        yield* fs.symlink(plugins, unreadable)
        yield* fs.rename(unreadable, file)
        yield* until(running.configProblems, (problems) =>
          problems.some((problem) => problem.includes("could not be read")),
        )
        assert.strictEqual((yield* running.start(event)).model, "from-x")
        assert.include(
          (yield* running.list).map((plugin) => plugin.pluginId),
          "x",
        )
      }).pipe(Effect.scoped, Effect.provide(services)),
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
          (yield* second.list).map((p) => p.pluginId),
          ["y", "x"],
        )
        assert.strictEqual((yield* second.start(event)).model, "from-x")
      }).pipe(Effect.scoped, Effect.provide(services)),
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

test(
  "public Effect and Promise session.list and get expose only the public session projection",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const { sessionId } = yield* sessions.run(yield* runInput(yield* makeRepository, { harness: "pi" }))
    const internal = yield* until(sessions.get(sessionId), (s) => s.terminal !== null)
    assert.isNotEmpty(internal.routing?.trace)
    assert.isNotEmpty(internal.task)
    const views: Array<PublicSession.Info | undefined> = []

    yield* (yield* PluginHost).load([
      toBuiltin({
        id: "effect-views",
        effect: ({ session }) =>
          Effect.gen(function* () {
            views.push((yield* session.list())[0], yield* session.get(sessionId))
          }),
      }),
      toBuiltin({
        id: "promise-views",
        setup: async ({ session }) => {
          views.push((await session.list())[0], await session.get(sessionId))
        },
      }),
    ])

    const keys = [
      "sessionId",
      "environmentId",
      "projectId",
      "parentSessionId",
      "title",
      "agent",
      "harness",
      "provider",
      "model",
      "directory",
      "state",
      "execution",
      "createdAt",
      "activeAt",
    ]

    assert.sameMembers(Object.keys(PublicSession.Info.fields), keys)
    assert.lengthOf(views, 4)

    for (const view of views) {
      assert.ok(view)
      assert.strictEqual(view.sessionId, sessionId)
      assert.strictEqual(view.environmentId, internal.environmentId)
      assert.sameMembers(Object.keys(view), keys)
      assert.sameMembers(Object.keys(JSON.parse(JSON.stringify(view))), keys)
    }
  }),
)

const missingId = PublicSession.Id.make("ses_0123456789abABCDEFGHIJKLMN")

const promiseProbe = (id: string, errors: Array<unknown>) =>
  toBuiltin({
    id: "promise-probe",
    setup: async ({ session }) => {
      await session.send(id, { text: "hi" }).catch((error: Error) => errors.push(error))
      await session.stop(id).catch((error: Error) => errors.push(error))
    },
  })

onHost("both public plugin forms reject a qualified id at decoding before invoking send or stop", () =>
  Effect.gen(function* () {
    const id = `mb/${missingId}`
    const calls: Array<string> = []
    const effect: Array<unknown> = []
    const promise: Array<unknown> = []

    const probes = [
      toBuiltin({
        id: "effect-probe",
        effect: ({ session }) =>
          Effect.gen(function* () {
            effect.push(Result.getOrThrow(Exit.findDefect(yield* Effect.exit(session.send(id, { text: "hi" })))))
            effect.push(Result.getOrThrow(Exit.findDefect(yield* Effect.exit(session.stop(id)))))
          }),
      }),
      promiseProbe(id, promise),
    ]

    const called = (operation: string) => {
      calls.push(operation)

      return Effect.die("invalid session id reached the host")
    }

    const watch = (probe: Plugin.Plugin): Plugin.Plugin => ({
      id: probe.id,
      effect: (ctx) =>
        probe.effect({
          ...ctx,
          session: { ...ctx.session, send: () => called("send"), stop: () => called("stop") },
        }),
    })

    const plugins = yield* makePlugins(candidates(probes.map(watch)))

    assert.deepStrictEqual(
      (yield* plugins.list).map((plugin) => plugin.status),
      ["active", "active"],
    )
    assert.isEmpty(calls)

    for (const [send, stop] of [effect, promise]) {
      assert.instanceOf(send, Error)
      assert.instanceOf(stop, Error)
      assert.include(send.message, "session.send")
      assert.include(stop.message, "session.stop")
      assert.include(send.message, '["sessionId"]')
      assert.include(stop.message, '["sessionId"]')
    }

    assert.include(promise[0], { pluginId: "promise-probe", operation: "session.send" })
    assert.include(promise[1], { pluginId: "promise-probe", operation: "session.stop" })
  }),
)

it.effect("a missing exact id fails as a typed operation for both public plugin forms", () =>
  Effect.gen(function* () {
    const id = missingId
    const effect: Array<unknown> = []
    const promise: Array<unknown> = []
    const reads: Array<string> = []

    const layer = testLayer({
      plugins: [
        toBuiltin({
          id: "effect-probe",
          effect: ({ session }) =>
            Effect.gen(function* () {
              effect.push(yield* session.send(id, { text: "hi" }).pipe(Effect.flip, Effect.orDie))
              effect.push(yield* session.stop(id).pipe(Effect.flip, Effect.orDie))
            }),
        }),
        promiseProbe(id, promise),
      ],
      sessionStore: (store) => ({
        ...store,
        sessionIdentity: (key) => {
          reads.push(key)

          return store.sessionIdentity(key)
        },
        getSession: (key) => {
          reads.push(key)

          return store.getSession(key)
        },
      }),
    })

    yield* Effect.void.pipe(Effect.provide(layer))

    for (const [send, stop] of [effect, promise]) {
      assert.instanceOf(send, SessionSendFailed)
      assert.instanceOf(stop, SessionStopFailed)
      assert.strictEqual(send.message, `No session ${id} here`)
      assert.strictEqual(stop.message, `No session ${id} here`)
    }

    assert.include(promise[0], { pluginId: "promise-probe", operation: "session.send" })
    assert.include(promise[1], { pluginId: "promise-probe", operation: "session.stop" })
    assert.deepStrictEqual(reads, [id, id, id, id])
  }),
)

describe("plugins: event.subscribe", () => {
  test(
    "a consumer that holds up its events does not hold up the commits, and gets every event in order once it goes on",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const sessions = yield* Session.Service
      yield* yieldToIo
      yield* sessions.run(yield* runInput(repo, { harness: "pi" }))
      const second = yield* sessions.run(yield* runInput(repo, { harness: "pi" }))
      assert.deepStrictEqual(held, [])
      release()
      yield* until(
        Effect.sync(() => held),
        (events) =>
          events.some(
            (event) => event.durable.aggregateId === second.sessionId && event.type === "session.inbox.delivered",
          ),
      )

      assert.isTrue(held.every((event) => isPublicEventType(event.type)))
      assert.isFalse(
        held.some(
          (event) =>
            "runtime" in event.data || "processId" in event.data || "routing" in event.data || "target" in event.data,
        ),
      )

      for (const aggregate of new Set(held.map((event) => event.durable.aggregateId))) {
        const seqs = held.flatMap((event) => (event.durable.aggregateId === aggregate ? [event.durable.seq] : []))
        assert.isTrue(seqs.every((seq, i) => i === 0 || seq > seqs[i - 1]!))
      }

      const created = held.find(
        (event) => event.durable.aggregateId === second.sessionId && event.type === "session.created",
      )

      assert.ok(created)
      assert.match(created.eventId, /^evt_/)
      assert.strictEqual(Number.isFinite(created.createdAt), true)
      assert.isFalse("id" in created || "created" in created)
    }),
    { plugins: [watcher] },
  )
})

describe("plugins: tool.execute.before hook", () => {
  const sampleEvent: ToolExecuteBefore = {
    session: {
      sessionId: "s1",
      agent: "general",
      projectId: "p1",
      projectDir: "/tmp/projects/p1",
      directory: "/tmp/work",
    },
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
        listed.find((p) => p.pluginId === "crasher"),
        { calls: 3, crashed: 3, refused: 0 },
      )
      assert.deepInclude(
        listed.find((p) => p.pluginId === "effect-tool"),
        { calls: 3, refused: 1 },
      )
      assert.deepInclude(
        listed.find((p) => p.pluginId === "promise-tool"),
        { calls: 2, refused: 1 },
      )
    }),
    {
      plugins: [
        Plugin.define({
          id: "crasher",
          effect: (ctx) => ctx.tool.hook("experimental.execute.before", () => Effect.die("boom")),
        }),
        Plugin.define({
          id: "effect-tool",
          effect: (ctx) =>
            ctx.tool.hook("experimental.execute.before", (event) => {
              assert.isTrue(Object.isFrozen(event))
              assert.isTrue(Object.isFrozen(event.session))
              assert.isTrue(Object.isFrozen(event.input))

              return event.tool === "Write" && event.input.file_path === "/blocked"
                ? Effect.fail(new ToolRefused({ reason: "effect blocked" }))
                : Effect.void
            }),
        }),
        toBuiltin(
          PromisePlugin.define({
            id: "promise-tool",
            setup: async (ctx) => {
              await ctx.tool.hook("experimental.execute.before", async (event) => {
                if (event.tool === "Bash" && event.input.command === "danger")
                  throw new PromiseToolRefused({ reason: "promise blocked" })
              })
            },
          }),
        ),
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
        listed.find((p) => p.pluginId === "slow-tool"),
        { calls: 1, timedOut: 1, refused: 0 },
      )
      assert.deepInclude(
        listed.find((p) => p.pluginId === "after-slow"),
        { calls: 1, timedOut: 0, refused: 1 },
      )
      yield* TestClock.adjust(pastToolSleep)
    }),
    {
      plugins: [
        Plugin.define({
          id: "slow-tool",
          effect: (ctx) =>
            ctx.tool.hook("experimental.execute.before", () =>
              Effect.sync(() => (toolTimeoutEntered.value = true)).pipe(
                Effect.andThen(Effect.uninterruptible(Effect.sleep(pastToolSleep))),
              ),
            ),
        }),
        Plugin.define({
          id: "after-slow",
          effect: (ctx) =>
            ctx.tool.hook("experimental.execute.before", () =>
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
