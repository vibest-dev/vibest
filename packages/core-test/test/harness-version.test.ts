import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import type { Harness as HarnessPlugin } from "@vibest/plugin/effect"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { compareVersions, firstVersion } from "@vibest/schema/semver"
import { memoryBus } from "@vibest/testkit/unit-helpers"
import { ConfigProvider, Effect, Layer } from "effect"

import { harnessesLayer } from "../../core/fakes/harnesses.ts"
import { Harness, startable } from "../../core/src/harness.ts"

describe("compareVersions", () => {
  it("orders major, minor and patch numerically, and a pre-release before its release", () => {
    const ascending = [
      "1.2.3-alpha",
      "1.2.3-alpha.1",
      "1.2.3-alpha.beta",
      "1.2.3-beta.2",
      "1.2.3-beta.11",
      "1.2.3-rc.1",
      "1.2.3",
      "1.2.10",
      "1.10.0",
      "2.0.0",
    ]

    for (let i = 1; i < ascending.length; i++) {
      assert.isBelow(compareVersions(ascending[i - 1]!, ascending[i]!), 0, `${ascending[i - 1]} < ${ascending[i]}`)
      assert.isAbove(compareVersions(ascending[i]!, ascending[i - 1]!), 0, `${ascending[i]} > ${ascending[i - 1]}`)
    }

    assert.strictEqual(compareVersions("v1.5.20", "1.5.20"), 0)
    assert.strictEqual(compareVersions("not a version", "1.0.0"), 0)
  })

  it("reads the first version in a harness's output", () => {
    assert.strictEqual(firstVersion("2.1.332 (Claude Code)"), "2.1.332")
    assert.strictEqual(firstVersion("agy version 1.5.20-rc.1\n"), "1.5.20-rc.1")
    assert.isUndefined(firstVersion("no version here"))
  })
})

const versioned: HarnessPlugin.HarnessDefinition = {
  id: "versioned",
  binary: "versioned",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  ready: "runtime",
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => [], answer: () => [] },
  version: { min: "1.5.0", update: ["versioned", "update"] },
}

const world = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-harness-version-"))
  const shipped = path.join(root, "harnesses")
  fs.mkdirSync(path.join(shipped, "versioned"), { recursive: true })
  const bin = path.join(root, "bin")
  fs.mkdirSync(bin)
  const binary = path.join(bin, "versioned")
  const probes = path.join(root, "probes")

  const real = path.join(root, "real")

  const install = (version: string, at = binary) => {
    fs.writeFileSync(at, `#!/bin/sh\necho x >> "${probes}"\necho "versioned ${version} (build)"\n`)
    fs.chmodSync(at, 0o755)
  }

  const shim = (version: string) => {
    install(version, real)
    fs.writeFileSync(binary, `#!/bin/sh\nexec "${real}" "$@"\n`)
    fs.chmodSync(binary, 0o755)
  }

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer([versioned])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make(path.join(root, "vibest")))),
    Layer.provideMerge(
      Layer.succeed(EmbeddedAssets, () => ({ harnesses: shipped, skills: path.join(root, "skills") })),
    ),
    Layer.provideMerge(BunServices.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: root, PATH: `${bin}:/usr/bin:/bin` }))),
  )

  return {
    layer,
    install,
    shim,
    real,
    probeCount: () => fs.readFileSync(probes, "utf8").split("\n").filter(Boolean).length,
  }
}

describe("harness minimum version", () => {
  it.effect(
    "refuses a harness older than its minimum and names the update; reads again until the minimum is met, then keeps it",
    () => {
      const w = world()
      w.install("1.4.9")

      return Effect.gen(function* () {
        const harness = yield* Harness.Service
        const refused = yield* Effect.flip(startable("versioned", null))
        assert.strictEqual(refused.message, "versioned 1.4.9 is too old (requires >= 1.5.0). Run versioned update")
        assert.strictEqual(yield* harness.version("versioned"), "1.4.9")
        assert.strictEqual(w.probeCount(), 2)

        w.install("1.5.0-rc.10")
        assert.include((yield* Effect.flip(startable("versioned", null))).message, "is too old")

        w.install("1.5.0")
        yield* startable("versioned", null)
        assert.strictEqual(yield* harness.version("versioned"), "1.5.0")
        assert.strictEqual(w.probeCount(), 4)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect("sees an update behind a shim that never changes", () => {
    const w = world()
    w.shim("1.4.9")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.include((yield* Effect.flip(startable("versioned", null))).message, "1.4.9 is too old")

      w.install("1.5.0", w.real)
      assert.strictEqual(yield* harness.version("versioned"), "1.5.0")
      yield* startable("versioned", null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("reads the version from stdout only", () => {
    const w = world()
    w.install("1.5.0")
    const script = fs.readFileSync(path.join(w.real, "..", "bin", "versioned"), "utf8")
    fs.writeFileSync(
      path.join(w.real, "..", "bin", "versioned"),
      script.replace("#!/bin/sh\n", "#!/bin/sh\necho '(node:1) Warning v22.11.0' >&2\n"),
    )

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.strictEqual(yield* harness.version("versioned"), "1.5.0")
    }).pipe(Effect.provide(w.layer))
  })
})
