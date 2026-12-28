import { assert, describe, it } from "@effect/vitest"
import { type HcClient, HcCoreTooOld, HcError, HcTransportError, type Notice, type api } from "@vibest/herdr-core-sdk"
import { Data, Effect, Fiber, FileSystem, Layer, Path, Queue, Ref, Stream } from "effect"
import { TestClock } from "effect/testing"

import { FOLLOW_ATTEMPTS, failure, HC_INSTALL, HcConnector, hcTerminal, make } from "../src/terminal-runtime.ts"

const HOME = "/run/home.sock"

const Notices = Data.taggedEnum<Notice>()

const platform = Layer.mergeAll(FileSystem.layerNoop({}), Path.layer)

const hello: api.HelloResult = {
  core: { id: "core-1", name: "home" },
  features: [],
  framed: false,
  generation: 1,
  methods: [],
  version: "0.1.22",
}

const down = (method: string) => new HcTransportError({ method, message: "no answer" })

const fakeClient = (
  socketPath: string,
  greeting: HcClient["hello"],
  subscriptions: Ref.Ref<Record<string, number>>,
): HcClient => ({
  socketPath,
  call: (method) => Effect.fail(down(method)),
  hello: Ref.update(subscriptions, (all) => ({ ...all, hello: (all["hello"] ?? 0) + 1 })).pipe(
    Effect.andThen(greeting),
  ),
  subscribe: () =>
    Stream.unwrap(
      Ref.update(subscriptions, (all) => ({ ...all, [socketPath]: (all[socketPath] ?? 0) + 1 })).pipe(
        Effect.as(Stream.fail(down("events.subscribe"))),
      ),
    ),
})

const hcOnPath = Layer.mergeAll(
  FileSystem.layerNoop({
    stat: (at) =>
      at.endsWith("/hc")
        ? Effect.succeed({ type: "File", mode: 0o755 } as FileSystem.File.Info)
        : Effect.fail(new Error("absent") as never),
  }),
  Path.layer,
)

const runtimeWith = (greeting: HcClient["hello"], fs: Layer.Layer<FileSystem.FileSystem | Path.Path> = platform) =>
  Effect.gen(function* () {
    const counts = yield* Ref.make<Record<string, number>>({})

    const runtime = yield* make({ socket: HOME }).pipe(
      Effect.provideService(HcConnector, { connect: (socket) => Effect.succeed(fakeClient(socket, greeting, counts)) }),
      Effect.provide(fs),
    )

    return { runtime, counts }
  })

describe("runtime-herdr-core errors, reconnects and doctor", () => {
  it("a send the core holds back is busy, a machine it cannot reach is unreachable", () => {
    const of = (kind: string) => failure(new HcError({ method: "terminal.send", kind, message: kind })).code

    assert.strictEqual(of("cancelled"), "busy")
    assert.strictEqual(of("blocked"), "busy")
    assert.strictEqual(of("unavailable"), "unreachable")
    assert.strictEqual(of("finished"), "not_found")
    assert.strictEqual(of("invalid_params"), "failed")
  })

  it.effect("vibestd's own core is followed past FOLLOW_ATTEMPTS failures; another core stops at FOLLOW_ATTEMPTS", () =>
    Effect.gen(function* () {
      const { runtime, counts } = yield* runtimeWith(Effect.succeed(hello))
      yield* runtime.process({ address: "t1", socket: HOME }).pipe(Effect.ignore)
      yield* runtime.process({ address: "t1", socket: "/run/other.sock" }).pipe(Effect.ignore)

      for (let i = 0; i < 3 * FOLLOW_ATTEMPTS; i++) yield* TestClock.adjust("30 seconds")

      const seen = yield* Ref.get(counts)
      assert.isAbove(seen[HOME] ?? 0, FOLLOW_ATTEMPTS)
      assert.strictEqual(seen["/run/other.sock"], FOLLOW_ATTEMPTS)
    }).pipe(Effect.scoped),
  )

  it.effect("doctor names the core's version, and asks it once whether it answers or not", () =>
    Effect.gen(function* () {
      const online = yield* runtimeWith(Effect.succeed({ ...hello, version: "hc 0.1.22" }))
      assert.deepStrictEqual(yield* online.runtime.doctor!([]), { name: "herdr-core 0.1.22", checks: [] })

      const offline = yield* runtimeWith(Effect.fail(down("hello")), hcOnPath)
      assert.deepStrictEqual(yield* offline.runtime.doctor!([]), {
        name: "herdr-core",
        checks: [{ ok: false, text: "herdr-core is not running", fix: "hc server start" }],
      })
      assert.strictEqual((yield* Ref.get(offline.counts))["hello"], 1)

      const missing = yield* runtimeWith(Effect.fail(down("hello")))
      assert.deepStrictEqual(yield* missing.runtime.doctor!([]), {
        name: "herdr-core",
        checks: [{ ok: false, text: "herdr-core is not installed", fix: HC_INSTALL }],
      })

      const old = new HcCoreTooOld({ socketPath: HOME, version: "0.1.9", minimum: "0.1.13", message: "update hc" })
      const blocked = yield* runtimeWith(Effect.fail(old))
      assert.deepStrictEqual(yield* blocked.runtime.doctor!([]), { name: "herdr-core", checks: [] })
      assert.strictEqual((yield* Ref.get(blocked.counts))["hello"], 1)
    }).pipe(Effect.scoped),
  )

  it.effect(
    "open runs the harness's launchEnv in the login shell's argv; caller env and PATH go only through terminal.run env (I-473)",
    () =>
      Effect.gen(function* () {
        const runs: Array<{ readonly argv: ReadonlyArray<string>; readonly env: Readonly<Record<string, string>> }> = []

        const client: HcClient = {
          socketPath: HOME,
          hello: Effect.succeed(hello),
          subscribe: () => Stream.fail(down("events.subscribe")),
          call: ((method: string, params: { argv: ReadonlyArray<string>; env: Record<string, string> }) => {
            if (method === "terminal.run") runs.push(params)

            return Effect.succeed({ address: "t2" })
          }) as HcClient["call"],
        }

        const runtime = yield* make({ socket: HOME }).pipe(
          Effect.provideService(HcConnector, { connect: () => Effect.succeed(client) }),
          Effect.provide(platform),
        )

        const launchEnv = { OPENCODE_CONFIG_CONTENT: '{"plugin":["vibest"]}' }
        const env = { ...launchEnv, API_KEY: "s3cret", PATH: "/vibestd/bin" }
        yield* runtime.open({
          directory: "/w",
          cwd: "/w",
          launch: { argv: ["opencode"], env, launchEnv },
          label: "main",
        })

        const argv = runs[0]?.argv.join(" ") ?? ""
        assert.include(argv, "OPENCODE_CONFIG_CONTENT=")
        assert.notInclude(argv, "s3cret")
        assert.notInclude(argv, "PATH=")
        assert.deepStrictEqual(runs[0]?.env, env)
      }).pipe(Effect.scoped),
  )

  it.effect("open falls back to the home core with no_parent when near points to an unreachable socket", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly socket: string; readonly params: { readonly no_parent?: boolean } }> = []

      const clientFor = (socketPath: string): HcClient => ({
        socketPath,
        hello: Effect.succeed(hello),
        subscribe: () => Stream.fail(down("events.subscribe")),
        call: ((method: string, params: { readonly no_parent?: boolean }) => {
          seen.push({ socket: socketPath, params })

          if (socketPath !== HOME) return Effect.fail(down(method))

          return Effect.succeed({ address: "t2" })
        }) as HcClient["call"],
      })

      const runtime = yield* make({ socket: HOME }).pipe(
        Effect.provideService(HcConnector, { connect: (socket) => Effect.succeed(clientFor(socket)) }),
        Effect.provide(platform),
      )

      const opened = yield* runtime.open({
        directory: "/work/demo",
        cwd: "/work/demo",
        launch: { argv: [], env: {} },
        label: "main",
        near: { address: "t1", socket: "/run/dead.sock" },
      })

      assert.deepStrictEqual(opened, { address: "t2" })
      assert.strictEqual(seen.length, 2)
      assert.strictEqual(seen[0]?.socket, "/run/dead.sock")
      assert.strictEqual(seen[1]?.socket, HOME)
      assert.strictEqual(seen[1]?.params.no_parent, true)
    }).pipe(Effect.scoped),
  )

  it.effect("attach names the terminal's address and pins the core it is on with HC_SOCKET", () =>
    Effect.gen(function* () {
      const { runtime } = yield* runtimeWith(Effect.succeed(hello))
      assert.deepStrictEqual(runtime.attach?.(undefined, { address: "t3", socket: HOME }), [
        "env",
        `HC_SOCKET=${HOME}`,
        "hc",
        "attach",
        "t3",
      ])
      assert.deepStrictEqual(runtime.attach?.(undefined, { address: "t3", socket: "/other.sock" }), [
        "env",
        "HC_SOCKET=/other.sock",
        "hc",
        "attach",
        "t3",
      ])
      assert.deepStrictEqual(runtime.attach?.(undefined), [])
    }).pipe(Effect.scoped),
  )

  it.effect(
    "open sends no_parent when only near is passed, parent + outlive_parent only when parent is passed, and never keep",
    () =>
      Effect.gen(function* () {
        const seen: Array<{
          readonly socket: string
          readonly params: {
            readonly parent?: string
            readonly outlive_parent?: boolean
            readonly no_parent?: boolean
            readonly keep?: boolean
          }
        }> = []

        const clientFor = (socketPath: string): HcClient => ({
          socketPath,
          hello: Effect.succeed(hello),
          subscribe: () => Stream.fail(down("events.subscribe")),
          call: ((
            method: string,
            params: {
              readonly parent?: string
              readonly outlive_parent?: boolean
              readonly no_parent?: boolean
              readonly keep?: boolean
            },
          ) => {
            seen.push({ socket: socketPath, params })

            if (params.parent === "gone")
              return Effect.fail(new HcError({ method, kind: "not_found", message: "gone" }))

            return Effect.succeed({ address: `t${seen.length}` })
          }) as HcClient["call"],
        })

        const runtime = yield* make({ socket: HOME }).pipe(
          Effect.provideService(HcConnector, { connect: (socket) => Effect.succeed(clientFor(socket)) }),
          Effect.provide(platform),
        )

        yield* runtime.open({
          directory: "/work/demo",
          cwd: "/work/demo",
          launch: { argv: [], env: {} },
          label: "entry",
          near: { address: "t9", socket: HOME },
        })

        assert.strictEqual(seen[0]?.socket, HOME)
        assert.strictEqual(seen[0]?.params.no_parent, true)
        assert.isUndefined(seen[0]?.params.parent)

        yield* runtime.open({
          directory: "/work/demo",
          cwd: "/work/demo",
          launch: { argv: [], env: {} },
          label: "subagent",
          parent: { address: "t1", socket: HOME },
          near: { address: "t9", socket: HOME },
        })

        assert.strictEqual(seen[1]?.socket, HOME)
        assert.strictEqual(seen[1]?.params.parent, "t1")
        assert.strictEqual(seen[1]?.params.outlive_parent, true)
        assert.isUndefined(seen[1]?.params.no_parent)

        yield* runtime.open({
          directory: "/work/demo",
          cwd: "/work/demo",
          launch: { argv: [], env: {} },
          label: "orphan",
          parent: { address: "gone", socket: HOME },
        })

        assert.strictEqual(seen[2]?.params.parent, "gone")
        assert.strictEqual(seen[3]?.params.no_parent, true)
        assert.isUndefined(seen[3]?.params.parent)
        assert.isTrue(seen.every((s) => s.params.keep === undefined))
      }).pipe(Effect.scoped),
  )

  it.effect(
    "sessionTerminals lists live terminals labelled with a session; each close kills only an idle shell whose label still names it",
    () =>
      Effect.gen(function* () {
        const labels = new Map<string, Readonly<Record<string, string>>>([
          ["t1", { "vibest.runtime": "hc", "vibest.session": "ses_a" }],
          ["t2", { "vibest.runtime": "hc", "vibest.session": "ses_b" }],
          ["t3", { "vibest.runtime": "hc" }],
          ["t5", { "vibest.runtime": "hc", "vibest.session": "ses_c" }],
        ])

        const calls: Array<string> = []

        const shell = { pid: 10, name: "zsh", argv: ["/bin/zsh", "-l"], cwd: "/" }
        const editor = { pid: 11, name: "vim", argv: ["vim", "notes.md"], cwd: "/" }

        const record = (address: string, state = "live") => ({
          address,
          state,
          pid: 10,
          foreground: address === "t5" ? editor : shell,
          labels: labels.get(address) ?? {},
        })

        const client: HcClient = {
          socketPath: HOME,
          hello: Effect.succeed(hello),
          subscribe: () => Stream.fail(down("events.subscribe")),
          call: ((method: string, params: { readonly terminal?: string }) => {
            calls.push(`${method} ${params.terminal ?? ""}`.trim())

            if (method === "terminal.list")
              return Effect.succeed({
                terminals: [record("t1"), record("t2"), record("t3"), record("t4", "finished"), record("t5")],
              })

            return Effect.succeed(record(params.terminal!))
          }) as HcClient["call"],
        }

        const runtime = yield* make({ socket: HOME }).pipe(
          Effect.provideService(HcConnector, { connect: () => Effect.succeed(client) }),
          Effect.provide(platform),
        )

        const found = yield* runtime.sessionTerminals!()
        assert.deepStrictEqual(
          found.map((s) => [s.terminal, s.sessionId]),
          [
            [{ address: "t1" }, "ses_a"],
            [{ address: "t2" }, "ses_b"],
            [{ address: "t5" }, "ses_c"],
          ],
        )

        labels.set("t2", { "vibest.runtime": "hc", "vibest.session": "ses_other" })
        calls.length = 0
        yield* found[0]!.close
        yield* found[1]!.close
        yield* found[2]!.close
        assert.deepStrictEqual(calls, [
          "terminal.get t1",
          "terminal.get t1",
          "terminal.kill t1",
          "terminal.rm t1",
          "terminal.get t2",
          "terminal.get t5",
        ])
      }).pipe(Effect.scoped),
  )

  it.effect(
    "a core that has just started is asked once more when it says what stands in front of a left terminal",
    () =>
      Effect.gen(function* () {
        const shell = { pid: 10, name: "zsh", argv: ["/bin/zsh"], cwd: "/" }
        const editor = { pid: 11, name: "vim", argv: ["vim", "notes.md"], cwd: "/" }

        for (const front of [shell, editor]) {
          const notices = yield* Queue.unbounded<Notice>()
          const calls: Array<string> = []
          let foreground: typeof shell | null = null

          const record = () => ({
            address: "t1",
            state: "live",
            pid: 10,
            argv: ["/bin/zsh"],
            foreground,
            labels: { "vibest.runtime": "hc", "vibest.session": "ses_a" },
          })

          const client: HcClient = {
            socketPath: HOME,
            hello: Effect.succeed(hello),
            subscribe: () => Stream.fromQueue(notices),
            call: ((method: string) =>
              Effect.sync(() => {
                calls.push(method)

                return method === "terminal.list" ? { terminals: [record()] } : record()
              })) as HcClient["call"],
          }

          const runtime = yield* make({ socket: HOME }).pipe(
            Effect.provideService(HcConnector, { connect: () => Effect.succeed(client) }),
            Effect.provide(platform),
          )

          const [left] = yield* runtime.sessionTerminals!()
          const closing = yield* Effect.forkChild(left!.close, { startImmediately: true })
          yield* TestClock.adjust("500 millis")
          assert.notInclude(calls, "terminal.kill", "nothing is known yet")

          foreground = front
          yield* Queue.offer(
            notices,
            Notices.Event({ event: { type: "foreground", terminal: "t1", seq: 1, data: { ...front } } }),
          )

          if (front === editor) yield* TestClock.adjust("2 seconds")
          yield* Fiber.join(closing)
          assert.deepStrictEqual(
            calls.filter((method) => method === "terminal.kill" || method === "terminal.rm"),
            front === shell ? ["terminal.kill", "terminal.rm"] : [],
          )
        }
      }).pipe(Effect.scoped),
  )

  it("hcTerminal omits the default socket and keeps secondary sockets", () => {
    assert.deepStrictEqual(hcTerminal(HOME, "t1pk", HOME), { address: "t1pk" })
    assert.deepStrictEqual(hcTerminal(HOME, "mac-mini/t1pk", HOME), { address: "mac-mini/t1pk" })
    assert.deepStrictEqual(hcTerminal("/other.sock", "t2", HOME), { address: "t2", socket: "/other.sock" })
    assert.deepStrictEqual(hcTerminal(HOME, "t1pk"), { address: "t1pk", socket: HOME })
  })
})
