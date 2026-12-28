import { assert, describe, it } from "@effect/vitest"
import { pathsLayer } from "@vibest/core/fakes/files"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness, harnessGet } from "@vibest/core/harness"
import { type PlanInput, upgradePlan } from "@vibest/core/harness/upgrade"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import type { HarnessUpgradePlan } from "@vibest/schema/session"
import { ConfigProvider, Effect, Layer, Path } from "effect"

const CLAUDE_SELF = { args: ["update"], paths: ["/.local/share/claude/"] }

const plan = (real: string, options: Partial<Omit<PlanInput, "exists">> & { files?: ReadonlyArray<string> } = {}) =>
  upgradePlan({
    located: options.located ?? "/u/.local/bin/claude",
    real,
    selfUpdate: options.selfUpdate,
    home: "/u/.vibest",
    path: "/usr/bin:/bin",
    exists: (file) => Effect.succeed((options.files ?? []).includes(file)),
  })

type RunPlan = Extract<HarnessUpgradePlan, { type: "run" }>

const run = (method: RunPlan["method"], argv: RunPlan["argv"], path: string, env: RunPlan["env"] = []): RunPlan => ({
  type: "run",
  method,
  argv,
  env,
  path,
  directory: "/u/.vibest",
})

describe("upgradePlan", () => {
  it.effect("upgrades each package manager's install with that manager, found from the real path", () =>
    Effect.gen(function* () {
      const bun = "/u/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/dist/cli.js"
      assert.deepStrictEqual(
        yield* plan(bun, { files: ["/u/.bun/bin/bun"] }),
        run("bun", ["/u/.bun/bin/bun", "add", "-g", "@earendil-works/pi-coding-agent@latest"], bun, [
          { name: "BUN_INSTALL", value: "/u/.bun" },
        ]),
      )

      const unscoped = "/u/.bun/install/global/node_modules/opencode-ai/bin/opencode"
      assert.deepStrictEqual(
        yield* plan(unscoped),
        run("bun", ["bun", "add", "-g", "opencode-ai@latest"], unscoped, [{ name: "BUN_INSTALL", value: "/u/.bun" }]),
      )

      const pnpm = "/u/Library/pnpm/global/5/.pnpm/@openai+x@1.0.0/node_modules/@openai/x/bin/x.js"
      assert.deepStrictEqual(
        yield* plan(pnpm, { files: ["/u/Library/pnpm/pnpm"] }),
        run("pnpm", ["/u/Library/pnpm/pnpm", "add", "-g", "@openai/x@latest"], pnpm, [
          { name: "PNPM_HOME", value: "/u/Library/pnpm" },
          { name: "PATH", value: "/u/Library/pnpm:/usr/bin:/bin" },
        ]),
      )

      const pnpmNoHome = "/opt/store/.pnpm/tool@2.0.0/node_modules/tool/cli.js"
      assert.deepStrictEqual(yield* plan(pnpmNoHome), run("pnpm", ["pnpm", "add", "-g", "tool@latest"], pnpmNoHome))

      const brewNode = "/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/cli.js"
      assert.deepStrictEqual(
        yield* plan(brewNode, { selfUpdate: CLAUDE_SELF, files: ["/opt/homebrew/bin/npm"] }),
        run(
          "npm",
          [
            "/opt/homebrew/bin/npm",
            "install",
            "-g",
            "--prefix",
            "/opt/homebrew",
            "--engine-strict",
            "@anthropic-ai/claude-code@latest",
          ],
          brewNode,
        ),
      )

      const miseNode = "/u/.local/share/mise/installs/node/22.1.0/lib/node_modules/tool/cli.js"
      assert.deepStrictEqual(
        yield* plan(miseNode),
        run(
          "npm",
          [
            "npm",
            "install",
            "-g",
            "--prefix",
            "/u/.local/share/mise/installs/node/22.1.0",
            "--engine-strict",
            "tool@latest",
          ],
          miseNode,
        ),
      )

      const mise = "/u/.local/share/mise/installs/claude/2.1.360/bin/claude"
      assert.deepStrictEqual(yield* plan(mise), run("mise", ["mise", "upgrade", "claude"], mise))

      const cellar = "/opt/homebrew/Cellar/opencode/2.4.5/bin/opencode"
      assert.deepStrictEqual(yield* plan(cellar), run("brew", ["brew", "upgrade", "opencode"], cellar))

      const cask = "/opt/homebrew/Caskroom/claude-code/2.1.360/claude"
      assert.deepStrictEqual(yield* plan(cask), run("brew", ["brew", "upgrade", "--cask", "claude-code"], cask))
    }),
  )

  it.effect("replaces the deprecated package of Pi by the present one", () =>
    Effect.gen(function* () {
      const npm = "/usr/local/lib/node_modules/@mariozechner/pi-coding-agent/dist/cli.js"
      assert.deepStrictEqual(
        yield* plan(npm),
        run(
          "npm",
          ["npm", "install", "-g", "--prefix", "/usr/local", "--force", "@earendil-works/pi-coding-agent@latest"],
          npm,
        ),
      )

      const bun = "/u/.bun/install/global/node_modules/@mariozechner/pi-coding-agent/dist/cli.js"
      assert.deepStrictEqual(
        yield* plan(bun),
        run("bun", ["bun", "add", "-g", "@earendil-works/pi-coding-agent@latest"], bun, [
          { name: "BUN_INSTALL", value: "/u/.bun" },
        ]),
      )
    }),
  )

  it.effect("runs the harness's own updater through the located launcher only where its own installer puts it", () =>
    Effect.gen(function* () {
      const native = "/u/.local/share/claude/versions/2.1.353/claude"
      assert.deepStrictEqual(
        yield* plan(native, { selfUpdate: CLAUDE_SELF }),
        run("self", ["/u/.local/bin/claude", "update"], native),
      )

      assert.deepStrictEqual(
        yield* plan("/opt/tools/claude", { located: "/opt/tools/claude", selfUpdate: CLAUDE_SELF }),
        {
          type: "unknown",
          path: "/opt/tools/claude",
          fix: "/opt/tools/claude update",
        },
      )
      assert.deepStrictEqual(yield* plan("/opt/tools/pi", { located: "/opt/tools/pi" }), {
        type: "unknown",
        path: "/opt/tools/pi",
        fix: "Update /opt/tools/pi with the tool that installed it",
      })
    }),
  )
})

const plugged: HarnessPlugin.HarnessDefinition = {
  id: "plugged",
  binary: "plugged",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => [], answer: () => [] },
  selfUpdate: { args: ["update"], paths: ["/.plugged/"] },
}

const world = (definition: HarnessPlugin.HarnessDefinition = plugged) => {
  const files = new Map<string, number>([
    ["/shipped/plugged", 0],
    ["/bin/node", 0],
  ])

  const links = new Map<string, string>()
  const shipped = { version: "1.0.0", on24: "", node: "22.19.0", login: "/bin" }

  const spawner = FakeSpawner.make((call) => {
    if (call.command === "/bin/sh") return { stdout: `PATH=${shipped.login}\n` }

    if (call.command === "/bin/node") return { stdout: `v${shipped.node}\n` }

    if (call.command === "/node24/bin/node") return { stdout: "v24.24.0\n" }

    if (call.command === "/node24/bin/plugged") return { stdout: `plugged ${shipped.on24}\n` }

    return { stdout: `plugged ${shipped.version}\n` }
  })

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer([definition])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make("/home/vibest"))),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => ({ harnesses: "/shipped" }))),
    Layer.provideMerge(Layer.mergeAll(spawner.layer, pathsLayer(files, links), Path.layer)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", PATH: "/bin" }))),
  )

  return {
    layer,
    install: (real: string, version: string) => {
      files.set("/bin/plugged", (files.get("/bin/plugged") ?? 0) + 1)
      links.set("/bin/plugged", real)
      shipped.version = version
    },
    useNode: (version: string) => {
      shipped.node = version
    },
    addNode24: () => {
      files.set("/node24/bin/node", 0)
      shipped.login = "/node24/bin:/bin"
    },
    installOnNode24: (version: string) => {
      files.set("/node24/bin/plugged", (files.get("/node24/bin/plugged") ?? 0) + 1)
      links.set("/node24/bin/plugged", "/node24/lib/node_modules/plugged/cli.js")
      shipped.on24 = version
    },
    spawned: () => spawner.calls.map((call) => call.line),
  }
}

describe("harness upgrade plan", () => {
  it.effect("is on harness.get for an installed harness, read again with its version after the file changes", () => {
    const w = world()

    return Effect.gen(function* () {
      assert.isUndefined((yield* harnessGet("plugged")).upgrade)

      w.install("/home/.plugged/1.0.0/plugged", "1.0.0")
      const before = yield* harnessGet("plugged")
      assert.strictEqual(before.version, "1.0.0")
      assert.deepStrictEqual(before.upgrade, {
        type: "run",
        method: "self",
        argv: ["/bin/plugged", "update"],
        env: [],
        path: "/home/.plugged/1.0.0/plugged",
        directory: "/home/vibest",
      })

      w.install("/usr/local/lib/node_modules/plugged/cli.js", "1.1.0")
      const after = yield* harnessGet("plugged")
      assert.strictEqual(after.version, "1.1.0")
      assert.strictEqual(after.upgrade?.type === "run" && after.upgrade.method, "npm")

      w.install("/opt/plugged", "1.1.0")
      assert.deepStrictEqual((yield* harnessGet("plugged")).upgrade, {
        type: "unknown",
        path: "/opt/plugged",
        fix: "/bin/plugged update",
      })
      assert.isFalse(w.spawned().some((line) => line.endsWith(" update") || line.includes(" install ")))
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("keeps an outdated harness while the Node.js that would run the new one is too old", () => {
    const w = world({ ...plugged, version: { min: "1.5.0", node: "22.19.0", beforeUpdate: "Update Node.js first." } })
    const npm = "/usr/local/lib/node_modules/plugged/cli.js"
    const bun = "/home/.bun/install/global/node_modules/plugged/cli.js"

    return Effect.gen(function* () {
      w.useNode("20.20.2")

      for (const real of [npm, bun]) {
        w.install(real, "1.4.9")
        assert.deepStrictEqual((yield* harnessGet("plugged")).upgrade, {
          type: "unknown",
          path: real,
          fix: "plugged 1.4.9 is too old (requires >= 1.5.0). Update Node.js first. Then run vibest harness upgrade plugged",
        })
      }

      w.install("/home/.plugged/1.4.9/plugged", "1.4.9")
      assert.strictEqual((yield* harnessGet("plugged")).upgrade?.type, "run")

      w.useNode("22.19.0")
      w.install(npm, "1.4.9")
      assert.strictEqual((yield* harnessGet("plugged")).upgrade?.type, "run")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("upgrades an outdated harness once the login shell has a Node.js that is new enough", () => {
    const w = world({ ...plugged, version: { min: "1.5.0", node: "22.19.0" } })

    return Effect.gen(function* () {
      w.useNode("20.20.2")
      w.install("/usr/local/lib/node_modules/plugged/cli.js", "1.4.9")
      assert.strictEqual((yield* harnessGet("plugged")).upgrade?.type, "unknown")

      w.addNode24()
      const { upgrade } = yield* harnessGet("plugged")
      assert.include(upgrade?.type === "run" ? upgrade.argv : [], "/usr/local")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("upgrades the harness of the login shell's Node.js when both Node.js have one of their own", () => {
    const w = world({ ...plugged, version: { min: "1.5.0", node: "22.19.0" } })

    return Effect.gen(function* () {
      w.useNode("20.20.2")
      w.install("/usr/local/lib/node_modules/plugged/cli.js", "1.4.9")
      w.addNode24()
      w.installOnNode24("1.4.8")

      const { version, upgrade } = yield* harnessGet("plugged")
      assert.strictEqual(version, "1.4.8")
      assert.strictEqual(upgrade?.path, "/node24/lib/node_modules/plugged/cli.js")
      assert.deepStrictEqual(upgrade?.type === "run" ? upgrade.argv : [], [
        "npm",
        "install",
        "-g",
        "--prefix",
        "/node24",
        "--engine-strict",
        "plugged@latest",
      ])

      w.installOnNode24("1.5.0")
      const after = yield* harnessGet("plugged")
      assert.strictEqual(after.version, "1.5.0")
      assert.strictEqual(after.status.type, "available")
      assert.strictEqual(yield* (yield* Harness.Service).path, "/node24/bin:/bin")
    }).pipe(Effect.provide(w.layer))
  })
})
