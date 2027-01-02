import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunFileSystem, BunPath } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { PlatformNode } from "@vibest/core/effect/platform"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness, pendingSetups, startable } from "@vibest/core/harness"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, Layer } from "effect"

const marked: HarnessPlugin.HarnessDefinition = {
  id: "marked",
  binary: "sh",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => [], answer: () => [] },
  setup: {
    description: "Mark the plugin",
    file: ({ userHome }) => path.join(userHome, "harness", "config.txt"),
    edit: (current, { pluginDir }) =>
      current === "broken"
        ? { reason: "broken" }
        : current?.includes(pluginDir)
          ? undefined
          : { after: `${current ?? ""}${pluginDir}\n` },
  },
}

const locateSh = FakeSpawner.make(() => ({ stdout: "/bin/sh\n" })).layer

const fileExecutable = Layer.succeed(PlatformNode.FileExecutable, (file) =>
  Effect.promise(() =>
    fs.promises.access(file, fs.constants.X_OK).then(
      () => true,
      () => false,
    ),
  ),
)

const linked: HarnessPlugin.HarnessDefinition = {
  ...marked,
  id: "linked",
  setup: { description: "Link the plugin", file: ({ userHome }) => path.join(userHome, "agent", "vibest"), link: true },
}

const world = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-harness-setup-"))
  const shipped = path.join(root, "cache", "1.0", "harnesses")

  for (const id of ["marked", "linked"]) fs.mkdirSync(path.join(shipped, id), { recursive: true })
  const home = path.join(root, "home")
  const file = path.join(home, "harness", "config.txt")

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer([marked, linked])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make(path.join(root, "vibest")))),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => ({ harnesses: shipped }))),
    Layer.provideMerge(Layer.mergeAll(BunFileSystem.layer, BunPath.layer, fileExecutable, locateSh)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: home, PATH: "/bin" }))),
  )

  return { root, home, file, layer, stable: path.join(root, "vibest", "harness", "plugins", "marked") }
}

describe("harness setup", () => {
  it.effect(
    "names the stable plugin folder, and the harness is unavailable until the reviewed change is applied",
    () => {
      const w = world()

      return Effect.gen(function* () {
        const harness = yield* Harness.Service
        assert.strictEqual(
          fs.readlinkSync(path.join(w.root, "vibest", "harness", "plugins")),
          path.join(w.root, "cache", "1.0", "harnesses"),
        )
        const plan = yield* harness.setup("marked")
        assert.deepStrictEqual(plan, {
          harness: "marked",
          description: "Mark the plugin",
          file: w.file,
          before: null,
          after: `${w.stable}\n`,
        })
        const refused = yield* Effect.flip(startable("marked", null))
        assert.include(refused.message, "vibest harness setup marked")

        yield* harness.install("marked", null)
        assert.strictEqual(fs.readFileSync(w.file, "utf8"), `${w.stable}\n`)
        assert.isUndefined(yield* harness.setup("marked"))
        yield* startable("marked", null)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect(
    "leaves the file as it is when it changed since the review, or when the harness refuses its content",
    () => {
      const w = world()
      fs.mkdirSync(path.dirname(w.file), { recursive: true })
      fs.writeFileSync(w.file, "mine\n")

      return Effect.gen(function* () {
        const harness = yield* Harness.Service
        const stale = yield* Effect.flip(harness.install("marked", null))
        assert.include(stale.message, "changed since you reviewed it")
        assert.strictEqual(fs.readFileSync(w.file, "utf8"), "mine\n")

        fs.writeFileSync(w.file, "broken")
        const broken = yield* Effect.flip(harness.setup("marked"))
        assert.strictEqual(broken.message, `${w.file}: broken`)
        assert.strictEqual(fs.readFileSync(w.file, "utf8"), "broken")
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect("a broken file fails the list of every installed harness, and an unknown harness is refused", () => {
    const w = world()
    fs.mkdirSync(path.dirname(w.file), { recursive: true })
    fs.writeFileSync(w.file, "broken")

    return Effect.gen(function* () {
      const broken = yield* Effect.flip(pendingSetups(undefined))
      assert.strictEqual(broken.message, `${w.file}: broken`)
      const unknown = yield* Effect.flip(pendingSetups("nope"))
      assert.include(unknown.message, "no plugin provides harness nope")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("adds a link to the plugin folder, and leaves what somebody else put there", () => {
    const w = world()
    const file = path.join(w.home, "agent", "vibest")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      yield* harness.install("linked", null)

      assert.strictEqual(fs.readlinkSync(file), path.join(path.dirname(w.stable), "linked"))
      assert.isUndefined(yield* harness.setup("linked"))

      fs.unlinkSync(file)
      fs.mkdirSync(file)
      const refused = yield* Effect.flip(harness.install("linked", null))
      assert.include(refused.message, "something else stands there")
      assert.isTrue(fs.lstatSync(file).isDirectory())
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("writes through a symlinked file and keeps its mode", () => {
    const w = world()
    const dotfile = path.join(w.root, "dotfiles", "config.txt")
    fs.mkdirSync(path.dirname(dotfile), { recursive: true })
    fs.writeFileSync(dotfile, "mine\n")
    fs.chmodSync(dotfile, 0o640)
    fs.mkdirSync(path.dirname(w.file), { recursive: true })
    fs.symlinkSync(dotfile, w.file)

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      yield* harness.install("marked", "mine\n")
      assert.isTrue(fs.lstatSync(w.file).isSymbolicLink())
      assert.strictEqual(fs.readFileSync(dotfile, "utf8"), `mine\n${w.stable}\n`)
      assert.strictEqual(fs.statSync(dotfile).mode & 0o777, 0o640)
    }).pipe(Effect.provide(w.layer))
  })
})
