import { assert, describe, it } from "@effect/vitest"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { makePluginLoader } from "@vibest/cli/vibestd/plugin-loader.bun"
import { type Candidate, DEBOUNCE, PluginLoader, Plugins, PluginsNotActive, RECHECK } from "@vibest/core/plugin"
import { Plugin } from "@vibest/plugin/builtin"
import {
  Cause,
  Clock,
  Duration,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Logger,
  Path,
  Queue,
  References,
  Schedule,
  Stream,
} from "effect"
import { TestClock } from "effect/testing"

import { candidate, event, host, supervise as supervisePlugins } from "./plugin-host.ts"

const events: Array<string> = []

const logged = (id: string, tag: string, setup: Effect.Effect<void> = Effect.void) =>
  Plugin.define({
    id,
    effect: (ctx) =>
      Effect.gen(function* () {
        events.push(`setup ${tag}`)
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push(`close ${tag}`)))
        yield* ctx.session.hook("start.before", (e) => Effect.sync(() => void (e.model = tag)))
        yield* setup
      }),
  })

const a1 = candidate("a", "1", logged("a", "a1"))
const a2 = candidate("a", "2", logged("a", "a2"))
const b1 = candidate("b", "1", logged("b", "b1"))
const c1 = candidate("c", "1", logged("c", "c1"))

const takeEvents = Effect.sync(() => events.splice(0))

describe("plugins: activation", () => {
  it.effect(
    "P17: a failing setup keeps the last working revision, is not retried while unchanged, and a fix recovers",
    () =>
      host((h) =>
        Effect.gen(function* () {
          const broken = candidate("b", "2", logged("b", "b2", Effect.die("setup boom")))
          yield* h.activate([a1, b1, c1])
          yield* takeEvents
          yield* h.activate([a1, broken, c1])
          assert.deepStrictEqual(yield* takeEvents, [
            "close c1",
            "close b1",
            "setup b2",
            "close b2",
            "setup b1",
            "setup c1",
          ])
          const [, b] = yield* h.service.list
          assert.deepInclude(b, { pluginId: "b", status: "active", revision: "1" })
          assert.include(b!.error, "revision 2 failed, still running 1: setup boom")
          assert.strictEqual((yield* h.service.start(event)).trace[1]!.changes[0]!.to, "b1")

          yield* h.activate([a2, broken, c1])
          assert.deepStrictEqual(
            yield* takeEvents,
            ["close c1", "close b1", "close a1", "setup a2", "setup b1", "setup c1"],
            "a change before b rebuilds it from the old revision, not the failed one",
          )

          yield* h.activate([a2, candidate("b", "3", logged("b", "b3")), c1])
          assert.deepStrictEqual(yield* takeEvents, ["close c1", "close b1", "setup b3", "setup c1"])
          const [, fixed] = yield* h.service.list
          assert.deepInclude(fixed, { status: "active", revision: "3" })
          assert.isUndefined(fixed!.error)
        }),
      ),
  )

  it.effect(
    "P17: a revision that fails to import with changed options is failed; the old one is not kept or restored",
    () =>
      host((h) =>
        Effect.gen(function* () {
          yield* h.activate([a1, b1])
          yield* takeEvents
          yield* h.activate([candidate("a", "2", { error: "import failed: SyntaxError" }, { level: 2 }), b1])
          assert.deepStrictEqual(yield* takeEvents, ["close b1", "close a1", "setup b1"])
          const [a, b] = yield* h.service.list
          assert.deepInclude(a, { status: "failed", revision: "2" })
          assert.strictEqual(a!.error, "import failed: SyntaxError")
          assert.deepInclude(b, { pluginId: "b", status: "active" })
        }),
      ),
  )

  it.effect("a failed import is logged once per revision, on first load and on an edit of a running plugin", () => {
    const warnings: Array<string> = []
    const logger = Logger.make(({ message }) => void warnings.push(String(message)))
    const failedLoads = () => warnings.filter((w) => w.includes("failed to load"))
    const broken = candidate("a", "2", { error: "import failed: SyntaxError" })
    const edited = candidate("b", "2", { error: "import failed: SyntaxError" })

    return host((h) =>
      Effect.gen(function* () {
        yield* h.activate([broken, b1])
        yield* h.activate([broken, b1])
        assert.deepStrictEqual(failedLoads(), ["plugin a failed to load: import failed: SyntaxError"])
        yield* h.activate([broken, edited])
        yield* h.activate([broken, edited])
        yield* takeEvents
        assert.deepStrictEqual(failedLoads(), [
          "plugin a failed to load: import failed: SyntaxError",
          "plugin b failed to load: import failed: SyntaxError",
        ])
        const [, b] = yield* h.service.list
        assert.deepInclude(b, { pluginId: "b", status: "active" })
      }),
    ).pipe(Effect.provideService(References.CurrentLoggers, new Set([logger])))
  })
})

const pluginFile = (id: string, key: string, model: string, imports = "") => `${imports}
import { type SessionStartBefore, Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
const c = (globalThis.__vibestReload ??= {})
c["import:${key}"] = (c["import:${key}"] ?? 0) + 1
export default Plugin.define({
  id: ${JSON.stringify(id)},
  effect: (ctx) => Effect.sync(() => { c["setup:${key}"] = (c["setup:${key}"] ?? 0) + 1 }).pipe(Effect.andThen(ctx.session.hook("start.before", (e) => Effect.sync(() => { e.model = ${model} })))),
})
`

const fsEventsDeliveryUnderLoad = Duration.seconds(60)
const TEST_TIMEOUT = Duration.toMillis(fsEventsDeliveryUnderLoad) * 2
const waiters = new Set<() => void>()

const wake = () => {
  for (const waiter of waiters) waiter()
}

const untilSignal = (ready: () => boolean, what: string, within: Duration.Input = fsEventsDeliveryUnderLoad) =>
  Effect.callback<void>((resume) => {
    const check = () => {
      if (!ready()) return
      waiters.delete(check)
      resume(Effect.void)
    }

    waiters.add(check)
    check()

    return Effect.sync(() => waiters.delete(check))
  }).pipe(Effect.timeoutOrElse({ duration: within, orElse: () => Effect.die(`gave up waiting for ${what}`) }))

const watchers = { open: 0, opened: 0 }

const watchGate = {
  hold: false,
  failures: new Map<string, (error: Error) => void>(),
}

const makeLoader = (): PluginLoader["Service"] => {
  const platform = makePluginLoader()

  return {
    ...platform,
    prepare: Effect.void,
    builtin: () => true,
    watch: (directory) =>
      Stream.callback<string, Error>((queue) =>
        Effect.gen(function* () {
          watchGate.failures.set(directory, (error) => void Queue.failCauseUnsafe(queue, Cause.fail(error)))
          yield* platform.watch(directory).pipe(
            Stream.runForEach((name) => (watchGate.hold ? Effect.void : Queue.offer(queue, name))),
            Effect.catch((error) => Queue.failCause(queue, Cause.fail(error))),
            Effect.forkIn(yield* Effect.scope, { startImmediately: true }),
          )
          watchers.open++
          watchers.opened++
          yield* Effect.addFinalizer(() => Effect.sync(() => void watchers.open--))
        }),
      ),
  }
}

const packageHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ directory: import.meta.dirname, prefix: ".tmp-" }))
  yield* fs.makeDirectory(path.join(dir, "plugins"))

  return dir
})

const supervise = (dir: string, builtins: ReadonlyArray<Candidate> = []) =>
  supervisePlugins(dir, Layer.sync(PluginLoader, makeLoader), builtins)

const eventually = <A, E, R>(f: Effect.Effect<A, E, R>, done: (a: A) => boolean, what: string) =>
  f.pipe(
    Effect.repeat({
      until: done,
      schedule: Schedule.spaced("20 millis").pipe(Schedule.upTo({ duration: fsEventsDeliveryUnderLoad })),
    }),
    Effect.filterOrElse(done, (a) => Effect.die(`gave up waiting for ${what}: ${JSON.stringify(a)}`)),
  )

const timers = Effect.gen(function* () {
  const clock = yield* TestClock.testClockWith(Effect.succeed)
  const armed: Array<number> = []

  const sleep = (duration: Duration.Duration) =>
    Effect.suspend(() => {
      const ms = Duration.toMillis(duration)
      armed.push(ms)
      wake()

      return clock.sleep(duration).pipe(Effect.ensuring(Effect.sync(() => armed.splice(armed.indexOf(ms), 1))))
    })

  const isArmed = (duration: Duration.Input) => {
    const ms = Duration.toMillis(Duration.fromInputUnsafe(duration))

    return untilSignal(() => armed.includes(ms), `a ${ms} ms timer`)
  }

  const fire = (duration: Duration.Input) =>
    isArmed(duration).pipe(Effect.andThen(clock.adjust(Duration.fromInputUnsafe(duration))))

  const clocked = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, Clock.Clock, Object.assign(Object.create(clock) as TestClock.TestClock, { sleep }))

  const rescanned = <A, E, R>(f: Effect.Effect<A, E, R>, done: (a: A) => boolean, what: string) =>
    isArmed(RECHECK).pipe(
      Effect.andThen(clock.adjust(RECHECK)),
      Effect.andThen(TestClock.withLive(eventually(clock.adjust(DEBOUNCE).pipe(Effect.andThen(f)), done, what))),
    )

  return { fire, clocked, rescanned }
})

describe("plugins: supervisor", () => {
  const builtinCandidate = (id: string) =>
    candidate(
      `builtin:${id}`,
      id,
      Plugin.define({ id, effect: (ctx) => ctx.session.hook("start.before", () => Effect.void) }),
    )

  const startedWith = (plugins: Plugins.Interface) =>
    plugins.start(event).pipe(Effect.map((s) => s.trace.map((t) => t.plugin)))

  it.effect(
    "P1: -<id> removes a builtin by exact id, -* and -prefix.* never match builtins, and un-removing needs no restart",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* packageHome
        const config = path.join(dir, "vibest.json")
        const builtins = [builtinCandidate("harness-x"), builtinCandidate("runtime-y"), builtinCandidate("runtime-z")]
        yield* fs.writeFileString(config, `{ "plugins": ["-*", "-runtime.*", "-runtime-*", "-harness-x"] }`)
        const plugins = yield* TestClock.withLive(supervise(dir, builtins))

        const active = plugins.list.pipe(
          Effect.map((rows) =>
            rows
              .filter((row) => row.status === "active")
              .map((row) => row.pluginId)
              .sort()
              .join(),
          ),
        )

        const untilActive = (want: string, what: string) =>
          TestClock.withLive(eventually(active, (ids) => ids === want, what))

        yield* untilActive("runtime-y,runtime-z", "the kept builtins")
        assert.deepStrictEqual(yield* TestClock.withLive(startedWith(plugins)), ["runtime-y", "runtime-z"])
        yield* fs.writeFileString(config, `{ "plugins": ["-runtime-y", "-harness-x"] }`)
        yield* untilActive("runtime-z", "runtime-y removed")
        assert.deepStrictEqual(yield* TestClock.withLive(startedWith(plugins)), ["runtime-z"])
        yield* fs.writeFileString(config, `{ "plugins": [] }`)
        yield* untilActive("harness-x,runtime-y,runtime-z", "the builtins back")
        assert.deepStrictEqual(yield* TestClock.withLive(startedWith(plugins)), ["harness-x", "runtime-y", "runtime-z"])
      }).pipe(Effect.scoped, Effect.provide(services)),
    TEST_TIMEOUT,
  )

  it.effect(
    "a saved agent file and a saved vibest.json count at once, without waiting for the next rescan",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* packageHome
        const config = path.join(dir, "vibest.json")
        const agent = path.join(dir, "agents", "reviewer.md")
        yield* fs.makeDirectory(path.dirname(agent))
        yield* fs.writeFileString(config, "{}")
        yield* fs.writeFileString(agent, "one")
        const plugin = Plugin.define({ id: "agent-files", effect: () => Effect.void })

        const agents: Candidate = {
          ...candidate("builtin:agent-files", "at first", plugin),
          revise: fs.readFileString(agent).pipe(
            Effect.orDie,
            Effect.map((revision) => ({ revision, plugin })),
          ),
        }

        const { clocked } = yield* timers
        const service = yield* clocked(supervise(dir, [agents]))
        yield* service.start(event)

        const savedAs = (file: string, text: string, want: string, what: string) =>
          TestClock.withLive(
            eventually(
              Effect.andThen(fs.writeFileString(file, text), service.list),
              (rows) => rows.flatMap((row) => (row.status === "active" ? [row.revision] : [])).join() === want,
              what,
            ),
          )

        yield* savedAs(agent, "two", "two", "the saved agent file")
        yield* savedAs(config, `{ "plugins": ["-agent-files"] }`, "", "the saved vibest.json")
      }).pipe(Effect.scoped, Effect.provide(services)),
    TEST_TIMEOUT,
  )

  it.effect(
    "a watcher that fails is set up again by the next rescan",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const dir = yield* packageHome
        yield* fs.writeFileString(path.join(dir, "vibest.json"), `{}`)
        yield* fs.writeFileString(path.join(dir, "plugins", "a.ts"), pluginFile("a", "rearm-a", `"a1"`))
        watchGate.hold = true
        const { clocked, rescanned } = yield* timers
        const service = yield* clocked(supervise(dir))
        yield* service.start(event)
        const opened = watchers.opened
        watchGate.failures.get(path.join(dir, "plugins"))!(new Error("EMFILE"))
        yield* rescanned(
          Effect.sync(() => watchers.opened),
          (n) => n > opened,
          "the watch to be set up again",
        )
      }).pipe(
        Effect.ensuring(Effect.sync(() => void (watchGate.hold = false))),
        Effect.scoped,
        Effect.provide(services),
      ),
    TEST_TIMEOUT,
  )

  it.effect("a start during setup is refused and names the plugins still loading", () =>
    host(
      (h) =>
        Effect.gen(function* () {
          const entered = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()

          const slow = Plugin.define({
            id: "slow",
            effect: () => Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
          })

          yield* Effect.sync(h.holdNow)

          const activating = yield* Effect.forkChild(
            h.activate([candidate("slow", "1", slow), candidate("later", "1", logged("later", "later"))]),
          )

          yield* Deferred.await(entered)
          const starting = yield* Effect.forkChild(h.service.start(event))
          yield* TestClock.adjust("10 seconds")
          const failed = yield* Effect.flip(Fiber.join(starting))
          assert.ok(failed instanceof PluginsNotActive)
          assert.deepStrictEqual(failed.plugins, ["slow", "later"])
          yield* Deferred.succeed(release, undefined)
          yield* Fiber.join(activating)
        }),
      "30 seconds",
    ),
  )
})
