import { assert, describe, it } from "@effect/vitest"
import { Bus, HarnessChanged } from "@vibest/core/bus"
import { pathsLayer } from "@vibest/core/fakes/files"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness, harnessGet, harnessList, startable } from "@vibest/core/harness"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { compareVersions, firstVersion } from "@vibest/schema/semver"
import { ConfigProvider, Deferred, Effect, Fiber, Layer, Path, PubSub } from "effect"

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
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => [], answer: () => [] },
  version: { min: "1.5.0" },
}

const world = (definition: HarnessPlugin.HarnessDefinition = versioned) => {
  const files = new Map<string, number>([["/shipped/versioned", 0]])
  const shipped = { version: "", real: "", stderr: "", exitCode: 0 }
  const counted = { probes: 0 }
  const answering = { when: Effect.void }

  const install = (version: string, at: "binary" | "real" = "binary") => {
    if (at === "real") shipped.real = version
    else {
      shipped.version = version
      shipped.real = ""
      files.set("/bin/versioned", (files.get("/bin/versioned") ?? 0) + 1)
    }
  }

  const shim = (version: string) => {
    install(version)
    shipped.real = version
  }

  const spawner = FakeSpawner.make((call) => {
    if (call.command === "/bin/sh") return { stdout: files.has("/bin/versioned") ? "/bin/versioned\n" : "" }
    counted.probes++

    const version = shipped.real || shipped.version

    return Effect.as(answering.when, {
      stdout: version === "" ? "" : `versioned ${version} (build)\n`,
      stderr: shipped.stderr,
      exitCode: shipped.exitCode,
    })
  })

  const layer = Harness.layer.pipe(
    Layer.provideMerge(memoryBus),
    Layer.provideMerge(harnessesLayer([definition])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make("/home/vibest"))),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => ({ harnesses: "/shipped" }))),
    Layer.provideMerge(Layer.mergeAll(spawner.layer, pathsLayer(files), Path.layer)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", PATH: "/bin" }))),
  )

  return {
    layer,
    install,
    shim,
    warn: (line: string, exitCode = 0) => {
      shipped.stderr = line
      shipped.exitCode = exitCode
    },
    answerAfter: (when: Effect.Effect<void>) => {
      answering.when = when
    },
    probeCount: () => counted.probes,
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
        assert.deepStrictEqual(refused.status, {
          type: "outdated",
          message: refused.message,
          update: ["vibest", "harness", "upgrade", "versioned"],
        })
        assert.strictEqual(
          refused.message,
          "versioned 1.4.9 is too old (requires >= 1.5.0). Run vibest harness upgrade versioned",
        )
        assert.strictEqual((yield* harness.check("versioned")).version, "1.4.9")
        assert.strictEqual(w.probeCount(), 2)

        w.install("1.5.0-rc.10")
        assert.include((yield* Effect.flip(startable("versioned", null))).message, "is too old")

        w.install("1.5.0")
        yield* startable("versioned", null)
        assert.strictEqual((yield* harness.check("versioned")).version, "1.5.0")
        assert.strictEqual(w.probeCount(), 4)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect("reads at the same time share one version check", () => {
    const w = world()
    w.install("1.4.9")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      const release = yield* Deferred.make<void>()
      w.answerAfter(Deferred.await(release))
      const read = Effect.map(harness.check("versioned"), ({ version }) => version)
      const reads = yield* Effect.forkChild(Effect.all([read, read], { concurrency: "unbounded" }))

      for (let i = 0; i < 100; i++) yield* Effect.yieldNow
      yield* Deferred.succeed(release, undefined)
      assert.deepStrictEqual(yield* Fiber.join(reads), ["1.4.9", "1.4.9"])
      assert.strictEqual(w.probeCount(), 1)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("says what to do before the update", () => {
    const w = world({ ...versioned, version: { min: "1.5.0", beforeUpdate: "Update Node.js first." } })
    w.install("1.4.9")

    return Effect.gen(function* () {
      assert.strictEqual(
        (yield* Effect.flip(startable("versioned", null))).message,
        "versioned 1.4.9 is too old (requires >= 1.5.0). Update Node.js first. Then run vibest harness upgrade versioned",
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("announces a harness outdated since vibestd started once an upgrade makes it available", () => {
    const w = world()
    w.install("1.4.9")

    return Effect.gen(function* () {
      const changes = yield* Effect.flatMap(Bus.Service, (bus) => bus.subscribe([HarnessChanged]))
      assert.strictEqual((yield* harnessList)[0]!.status.type, "outdated")

      w.install("1.5.0")
      assert.strictEqual((yield* harnessGet("versioned")).status.type, "available")
      yield* startable("versioned", null)
      yield* harnessList
      assert.deepStrictEqual(
        (yield* PubSub.takeAll(changes)).map((event) => event.data),
        [{ harness: "versioned" }],
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("announces each change of status: outdated, then set up after the upgrade, then available", () => {
    const registered = { now: false }

    const w = world({
      ...versioned,
      setup: {
        description: "Register the plugin",
        file: () => "/home/.versioned/settings.json",
        edit: () => (registered.now ? undefined : { after: "plugin\n" }),
      },
    })

    w.install("1.4.9")

    return Effect.gen(function* () {
      const changes = yield* Effect.flatMap(Bus.Service, (bus) => bus.subscribe([HarnessChanged]))
      assert.strictEqual((yield* harnessList)[0]!.status.type, "outdated")

      w.install("1.5.0")
      const setup = (yield* harnessGet("versioned")).status
      assert.deepStrictEqual(setup.type === "setup" && setup.setup, ["vibest", "harness", "setup", "versioned"])
      yield* harnessGet("versioned")

      registered.now = true
      assert.strictEqual((yield* harnessGet("versioned")).status.type, "available")
      yield* harnessList
      assert.deepStrictEqual(
        (yield* PubSub.takeAll(changes)).map((event) => event.data),
        [{ harness: "versioned" }, { harness: "versioned" }],
      )
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("sees an update behind a shim that never changes", () => {
    const w = world()
    w.shim("1.4.9")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.include((yield* Effect.flip(startable("versioned", null))).message, "1.4.9 is too old")

      w.install("1.5.0", "real")
      assert.strictEqual((yield* harness.check("versioned")).version, "1.5.0")
      yield* startable("versioned", null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("reads the version from stdout before stderr", () => {
    const w = world()
    w.install("1.5.0")
    w.warn("(node:1) Warning v22.11.0\n")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.strictEqual((yield* harness.check("versioned")).version, "1.5.0")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("refuses an old harness that writes its version to stderr", () => {
    const w = world()
    w.install("")
    w.warn("1.4.9\n")

    return Effect.gen(function* () {
      assert.include((yield* Effect.flip(startable("versioned", null))).message, "versioned 1.4.9 is too old")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("does not take Node's version in a crash for the harness's own, and refuses a harness that crashes", () => {
    const w = world({ ...versioned, version: { min: "1.5.0", beforeUpdate: "Update Node.js first." } })
    w.install("")
    w.warn("SyntaxError: no export named 'enableCompileCache'\n\nNode.js v20.20.2\n", 1)

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.isUndefined((yield* harness.check("versioned")).version)
      const refused = yield* Effect.flip(startable("versioned", null))
      assert.strictEqual(w.probeCount(), 2, "one run for each check")
      assert.strictEqual(refused.message, "versioned does not start. Update Node.js first. Then run vibest again")
      assert.strictEqual(refused.status?.type, "outdated")
    }).pipe(Effect.provide(w.layer))
  })
})
