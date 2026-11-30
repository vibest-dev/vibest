import fs from "node:fs"
import http from "node:http"
import type net from "node:net"
import os from "node:os"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, Exit, Layer, Option, Schema, Sink, Stdio, Stream } from "effect"

import * as Platform from "#platform"

import { askChoice, TypedAhead } from "../src/ask.ts"
import { Host } from "../src/host.ts"
import {
  attachCommand,
  chooseHarness,
  chooseRuntime,
  savedSetting,
  setupHarnesses,
  updateHarnesses,
} from "../src/onboard.ts"

const FAKE_INSTALL_SH = `#!/bin/sh
set -eu
[ "$HC_VERSION" = 0.1.22 ] || { echo "wrong HC_VERSION $HC_VERSION" >&2; exit 3; }
mkdir -p "$HC_INSTALL_DIR"
cat > "$HC_INSTALL_DIR/herdr-core" <<'EOF'
#!/bin/sh
[ "$1 $2" = "server start" ] && : > "$(dirname "$0")/started"
EOF
chmod 755 "$HC_INSTALL_DIR/herdr-core"
ln -s herdr-core "$HC_INSTALL_DIR/hc"
`

const decodeSaved = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))

const typed = (...answers: ReadonlyArray<string>) => {
  const left = [...answers]

  return Effect.succeed(
    Stream.suspend(() => {
      const line = left.shift()

      return line === undefined ? Stream.empty : Stream.make(new TextEncoder().encode(`${line}\n`))
    }),
  )
}

const world = (o: {
  readonly terminal: boolean
  readonly stdin: Stream.Stream<Uint8Array>
  readonly releases?: string
  readonly home?: string
}) => {
  const home = o.home ?? fs.mkdtempSync(path.join(os.tmpdir(), "vibest-onboard-"))
  const bin = path.join(home, ".local", "bin")

  const layer = Layer.mergeAll(
    Stdio.layerTest({
      stdinIsTerminal: Effect.succeed(o.terminal),
      stdoutIsTerminal: Effect.succeed(o.terminal),
      stdin: o.stdin,
      stdout: () => Sink.drain,
    }),
    Layer.effect(Layout, Layout.make(path.join(home, ".vibest"))),
    Layer.succeed(Host, {
      daemon: Platform.daemon,
      replacements: [],
      exec: Platform.exec,
      parseJsonc: Platform.parseJsonc,
    }),
    TypedAhead.layer,
    ConfigProvider.layer(
      ConfigProvider.fromUnknown({
        HOME: home,
        PATH: "/usr/bin:/bin",
        ...(o.releases !== undefined && { HERDR_RELEASES_URL: o.releases }),
      }),
    ),
  ).pipe(Layer.provideMerge(Platform.services))

  const config = path.join(home, ".vibest", "vibest.json")

  return {
    home,
    bin,
    config,
    layer,
    saved: () => decodeSaved(fs.readFileSync(config, "utf8")),
  }
}

type Client = Parameters<typeof chooseRuntime<never>>[0]

const fakeClient = (o: {
  readonly runtimes?: () => ReadonlyArray<{ readonly kind: string; readonly status: string }>
  readonly harnesses?: ReadonlyArray<string>
}): Client => ({
  "server.runtime": {
    "runtime.doctor": () =>
      Effect.sync(() => (o.runtimes?.() ?? []).map((row) => ({ ...row, name: row.kind, checks: [] }))),
  },
  "server.harness": {
    "harness.list": () =>
      Effect.succeed((o.harnesses ?? []).map((harness) => ({ harness, binary: harness, problem: null, models: [] }))),
  },
})

const runtimes = (rows: () => ReadonlyArray<{ readonly kind: string; readonly status: string }>) =>
  fakeClient({ runtimes: rows })

const serveInstaller = Effect.acquireRelease(
  Effect.callback<http.Server>((resume) => {
    const server = http.createServer((request, response) => {
      if (request.url !== "/core/install.sh") return void response.writeHead(404).end()
      response.writeHead(200, { "content-type": "text/plain" }).end(FAKE_INSTALL_SH)
    })

    server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)))
  }),
  (server) => Effect.sync(() => server.close()),
).pipe(
  Effect.map((server) => {
    const address = server.address()

    return `http://127.0.0.1:${(address as net.AddressInfo).port}/`
  }),
)

describe("onboarding in a plain terminal", () => {
  it.live("no runtime: y installs herdr-core from HERDR_RELEASES_URL, starts it and saves hc", () =>
    Effect.gen(function* () {
      const releases = yield* serveInstaller
      const w = world({ terminal: true, stdin: yield* typed("y"), releases })
      const started = path.join(w.bin, "started")

      const client = runtimes(() => [{ kind: "hc", status: fs.existsSync(started) ? "online" : "offline" }])

      const chosen = yield* chooseRuntime(client, { reuse: true, saveWithoutAsking: false }).pipe(
        Effect.provide(w.layer),
      )

      assert.strictEqual(chosen, "hc")
      assert.isTrue(fs.existsSync(started), "hc server start ran")
      assert.isTrue(fs.existsSync(path.join(w.bin, "hc")))
      assert.strictEqual(w.saved()["defaultRuntime"], "hc")
    }).pipe(Effect.scoped),
  )

  it.live("no runtime: anything but y installs nothing and fails naming how to install one", () =>
    Effect.gen(function* () {
      const w = world({ terminal: true, stdin: yield* typed("") })
      const client = runtimes(() => [{ kind: "hc", status: "offline" }])

      const exit = yield* Effect.exit(
        chooseRuntime(client, { reuse: true, saveWithoutAsking: false }).pipe(Effect.provide(w.layer)),
      )

      assert.isTrue(Exit.isFailure(exit))
      assert.include(String(exit), "releases.herdr.dev/core/install.sh")
      assert.isFalse(fs.existsSync(w.bin))
      assert.isFalse(fs.existsSync(w.config))
    }),
  )

  it.live("two runtimes: the numbered pick is saved beside the other keys and reused without asking", () =>
    Effect.gen(function* () {
      const w = world({ terminal: true, stdin: yield* typed("2", "") })
      fs.mkdirSync(path.dirname(w.config), { recursive: true })
      fs.writeFileSync(w.config, JSON.stringify({ plugins: ["-vibest.idle-stop"], cloneDirectory: "~/src" }))

      const client = runtimes(() => [
        { kind: "herdr", status: "online" },
        { kind: "rex", status: "online" },
        { kind: "hc", status: "online" },
      ])

      const first = yield* chooseRuntime(client, { reuse: true, saveWithoutAsking: false }).pipe(
        Effect.provide(w.layer),
      )

      assert.strictEqual(first, "rex")
      assert.deepStrictEqual(w.saved(), {
        plugins: ["-vibest.idle-stop"],
        cloneDirectory: "~/src",
        defaultRuntime: "rex",
      })

      const again = world({ terminal: true, stdin: Stream.empty, home: w.home })

      const reused = yield* chooseRuntime(client, { reuse: true, saveWithoutAsking: false }).pipe(
        Effect.provide(again.layer),
      )

      assert.strictEqual(reused, "rex")
    }),
  )

  it.live("not a terminal and no saved runtime: asks nothing and chooses nothing", () =>
    Effect.gen(function* () {
      const w = world({ terminal: false, stdin: Stream.never })

      const client = runtimes(() => [
        { kind: "hc", status: "online" },
        { kind: "rex", status: "online" },
      ])

      const chosen = yield* chooseRuntime(client, { reuse: true, saveWithoutAsking: false }).pipe(
        Effect.provide(w.layer),
      )

      assert.isUndefined(chosen)
      assert.isFalse(fs.existsSync(w.config))
    }),
  )

  it.live("vibest onboard's steps save the runtime and the coding agent without asking to save", () =>
    Effect.gen(function* () {
      const w = world({ terminal: true, stdin: yield* typed("", "2") })
      const online = runtimes(() => [{ kind: "hc", status: "online" }])

      const runtime = yield* chooseRuntime(online, { reuse: false, saveWithoutAsking: true }).pipe(
        Effect.provide(w.layer),
      )

      const harness = yield* chooseHarness(fakeClient({ harnesses: ["claude", "pi"] }), {
        saveWithoutAsking: true,
      }).pipe(Effect.provide(w.layer))

      assert.strictEqual(runtime, "hc")
      assert.strictEqual(harness, "claude")
      assert.deepStrictEqual(w.saved(), { defaultRuntime: "hc", defaultHarness: "claude" })
    }),
  )

  it.live("a choice re-asks on an answer out of range and takes Enter as the first", () =>
    Effect.gen(function* () {
      const w = world({ terminal: true, stdin: yield* typed("9", "x", "2") })
      const picked = yield* askChoice("Pick", ["a", "b"]).pipe(Effect.provide(w.layer))

      assert.strictEqual(Option.getOrUndefined(picked), 1)
    }),
  )

  it.live("answers pasted in one chunk reach consecutive questions", () =>
    Effect.gen(function* () {
      const w = world({ terminal: true, stdin: Stream.make(new TextEncoder().encode("1\ny\n2\ny\n")) })

      const online = runtimes(() => [
        { kind: "hc", status: "online" },
        { kind: "rex", status: "online" },
      ])

      const [runtime, harness] = yield* Effect.all([
        chooseRuntime(online, { reuse: true, saveWithoutAsking: false }),
        chooseHarness(fakeClient({ harnesses: ["claude", "pi"] }), { saveWithoutAsking: false }),
      ]).pipe(Effect.provide(w.layer))

      assert.strictEqual(runtime, "hc")
      assert.strictEqual(harness, "pi")
      assert.deepStrictEqual(w.saved(), { defaultRuntime: "hc", defaultHarness: "pi" })
    }),
  )

  it.live("defaults are read from a vibest.json with comments", () =>
    Effect.gen(function* () {
      const w = world({ terminal: false, stdin: Stream.empty })
      fs.mkdirSync(path.dirname(w.config), { recursive: true })
      fs.writeFileSync(w.config, '// mine\n{ "defaultRuntime": "rex", /* agent */ "defaultHarness": "pi", }\n')

      const saved = yield* Effect.all([savedSetting("defaultRuntime"), savedSetting("defaultHarness")]).pipe(
        Effect.provide(w.layer),
      )

      assert.deepStrictEqual(saved, ["rex", "pi"])
    }),
  )

  it.live("hc attach runs the installed hc after the HC_SOCKET assignment", () =>
    Effect.gen(function* () {
      const w = world({ terminal: false, stdin: Stream.empty })
      fs.mkdirSync(w.bin, { recursive: true })
      fs.writeFileSync(path.join(w.bin, "hc"), "", { mode: 0o755 })

      const argv = yield* attachCommand(["env", "HC_SOCKET=/s.sock", "hc", "attach", "t1"]).pipe(
        Effect.provide(w.layer),
      )

      assert.deepStrictEqual(argv, ["env", "HC_SOCKET=/s.sock", path.join(w.bin, "hc"), "attach", "t1"])
    }),
  )

  it.live(
    "after the prompts in a real terminal, every keystroke reaches the program it hands the terminal to",
    () =>
      Effect.promise(async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-ask-tty-"))
        const script = path.join(dir, "prompts-then-handoff.ts")
        const handoff = 'stty -icanon; printf "GOT:%s." "$(head -c 30)"'
        fs.writeFileSync(
          script,
          [
            `import { Effect, Layer } from "effect"`,
            `import { ChildProcess, ChildProcessSpawner } from "effect/process"`,
            `import * as Platform from ${JSON.stringify(path.resolve(import.meta.dirname, "../../platform-bun/src/bun.ts"))}`,
            `import { askChoice, askYesNo, TypedAhead } from ${JSON.stringify(path.resolve(import.meta.dirname, "../src/ask.ts"))}`,
            `await Effect.runPromise(Effect.gen(function* () {`,
            `  yield* askChoice("Runtime?", ["herdr", "hc"])`,
            `  yield* askYesNo("Install? [y/N]: ")`,
            `  console.log("HANDOFF")`,
            `  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner`,
            `  yield* spawner.exitCode(ChildProcess.make("sh", ["-c", ${JSON.stringify(handoff)}], { stdin: "inherit", stdout: "inherit", stderr: "inherit" }))`,
            `}).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(TypedAhead.layer, Platform.services))))`,
            `process.exit(0)`,
          ].join("\n"),
        )

        let screen = ""

        const shown = (pattern: RegExp) =>
          new Promise<void>((resolve, reject) => {
            const deadline = Date.now() + 10_000

            const poll = () =>
              pattern.test(screen)
                ? resolve()
                : Date.now() > deadline
                  ? reject(new Error(`no ${pattern} on screen:\n${screen}`))
                  : setTimeout(poll, 25)

            poll()
          })

        const child = Bun.spawn(["bun", script], {
          cwd: dir,
          terminal: {
            cols: 100,
            rows: 30,
            data: (_terminal, bytes) => void (screen += new TextDecoder().decode(bytes)),
          },
        })

        try {
          await shown(/Choose \[1\]: /)
          child.terminal!.write("2\r")

          await shown(/Install\? \[y\/N\]: /)
          child.terminal!.write("y\r")

          await shown(/HANDOFF/)
          await Bun.sleep(300)

          for (const key of "Say hello to the acme-api team") {
            child.terminal!.write(key)

            await Bun.sleep(10)
          }

          await shown(/GOT:Say hello to the acme-api team\./)
        } finally {
          child.kill()
          fs.rmSync(dir, { recursive: true, force: true })
        }
      }),
    30_000,
  )
})

describe("harness setup", () => {
  const plan = {
    harness: "agy",
    description: "Register the plugin",
    file: "/h/.gemini/config/plugins.json",
    before: '{"entries":[]}',
    after: '{"entries":[{"path":"/p"}]}',
  }

  const setupClient = () => {
    const applied: Array<{ readonly harness: string; readonly reviewed: string | null }> = []

    return {
      applied,
      client: {
        "server.harness": {
          "harness.setup": () => Effect.succeed([plan]),
          "harness.install": ({ payload }: { readonly payload: (typeof applied)[number] }) =>
            Effect.sync(() => void applied.push(payload)),
        },
      },
    }
  }

  it.live("applies only on y, with the file content the user reviewed", () =>
    Effect.gen(function* () {
      for (const [answer, applied] of [
        ["n", []],
        ["", []],
        ["y", [{ harness: "agy", reviewed: plan.before }]],
      ] as const) {
        const fake = setupClient()
        const w = world({ terminal: true, stdin: yield* typed(answer) })
        yield* setupHarnesses(fake.client).pipe(Effect.provide(w.layer))
        assert.deepStrictEqual<ReadonlyArray<unknown>>(fake.applied, applied, answer)
      }
    }),
  )

  it.live("not a terminal: refuses and changes nothing", () =>
    Effect.gen(function* () {
      const fake = setupClient()
      const w = world({ terminal: false, stdin: yield* typed("y") })
      const exit = yield* Effect.exit(setupHarnesses(fake.client).pipe(Effect.provide(w.layer)))
      assert.isTrue(Exit.isFailure(exit))
      assert.deepStrictEqual(fake.applied, [])
    }),
  )
})

describe("harness update", () => {
  const updateClient = (home: string, o: { readonly after?: string; readonly exit?: number } = {}) => {
    const ran = path.join(home, "updated")
    const version = () => (fs.existsSync(ran) ? (o.after ?? "1.6.0") : "1.4.0")

    const row = (harness: string, current: string) => ({
      harness,
      binary: harness,
      problem: null,
      models: [],
      version: current,
      minVersion: "1.5.0",
      update: ["/bin/sh", "-c", `touch "$0"; exit ${o.exit ?? 0}`, ran],
    })

    return {
      ran,
      client: {
        "server.harness": {
          "harness.list": () => Effect.sync(() => [row("old", version()), row("current", "1.5.0")]),
        },
      },
    }
  }

  it.live("offers only outdated harnesses, runs the update on y and checks the version again", () =>
    Effect.gen(function* () {
      for (const [answer, updated] of [
        ["n", false],
        ["", false],
        ["y", true],
      ] as const) {
        const w = world({ terminal: true, stdin: yield* typed(answer) })
        const fake = updateClient(w.home)
        const targets = yield* updateHarnesses(fake.client).pipe(Effect.provide(w.layer))
        assert.deepStrictEqual(
          targets.map((t) => t.harness),
          ["old"],
        )
        assert.strictEqual(fs.existsSync(fake.ran), updated, answer)
      }
    }),
  )

  it.live("fails when the update command fails or leaves the harness too old", () =>
    Effect.gen(function* () {
      for (const o of [{ exit: 3 }, { after: "1.4.5" }]) {
        const w = world({ terminal: true, stdin: yield* typed("y") })
        const exit = yield* Effect.exit(updateHarnesses(updateClient(w.home, o).client).pipe(Effect.provide(w.layer)))
        assert.isTrue(Exit.isFailure(exit), JSON.stringify(o))
      }
    }),
  )

  it.live("not a terminal: refuses and runs nothing", () =>
    Effect.gen(function* () {
      const w = world({ terminal: false, stdin: yield* typed("y") })
      const fake = updateClient(w.home)
      const exit = yield* Effect.exit(updateHarnesses(fake.client, "old").pipe(Effect.provide(w.layer)))
      assert.isTrue(Exit.isFailure(exit))
      assert.isFalse(fs.existsSync(fake.ran))
    }),
  )

  it.live("a named harness is offered even when current; an unknown one is refused", () =>
    Effect.gen(function* () {
      const w = world({ terminal: true, stdin: yield* typed("n") })
      const fake = updateClient(w.home)
      const targets = yield* updateHarnesses(fake.client, "current").pipe(Effect.provide(w.layer))
      assert.deepStrictEqual(
        targets.map((t) => t.harness),
        ["current"],
      )
      const exit = yield* Effect.exit(updateHarnesses(fake.client, "nope").pipe(Effect.provide(w.layer)))
      assert.isTrue(Exit.isFailure(exit))
    }),
  )
})
