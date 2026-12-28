import { assert, describe, it } from "@effect/vitest"
import { pathsLayer } from "@vibest/core/fakes/files"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness, harnessGet, harnessList, startable } from "@vibest/core/harness"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, Layer, Path } from "effect"

const late: HarnessPlugin.HarnessDefinition = {
  id: "late",
  binary: "late",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => ["models"], answer: (lines) => lines.map((model) => ({ model, default: false })) },
  version: { min: "1.0.0" },
}

const world = (definitions: ReadonlyArray<HarnessPlugin.HarnessDefinition> = [late]) => {
  const files = new Map<string, number>([["/shipped/late", 0]])
  const login = { path: "/login/bin:/bin", other: "" }
  const answering = { late: (_file: string, _path: string): FakeSpawner.Process => ({ stdout: "late 1.2.0\n" }) }

  const spawner = FakeSpawner.make((call) => {
    if (call.command === "/bin/zsh") return { stdout: `welcome banner\nHOME=/home\n${login.other}PATH=${login.path}\n` }

    if (call.command.endsWith("/late")) return answering.late(call.command, String(call.env?.["PATH"] ?? ""))

    if (call.command === "late") return { stdout: "late-model\n" }

    const dirs = String(call.env?.["PATH"] ?? "").split(":")
    const file = `/${call.args.at(-1)}`
    const found = dirs.find((dir) => files.has(`${dir}${file}`))

    return found === undefined ? { exitCode: 1 } : { stdout: `${found}${file}\n` }
  })

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer(definitions)),
    Layer.provideMerge(Layer.effect(Layout, Layout.make("/home/vibest"))),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => ({ harnesses: "/shipped" }))),
    Layer.provideMerge(Layer.mergeAll(spawner.layer, pathsLayer(files), Path.layer)),
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" })),
    ),
  )

  return {
    layer,
    install: (dir: string) => files.set(`${dir}/late`, 0),
    loginPath: (path: string) => {
      login.path = path
    },
    answer: (late: typeof answering.late) => {
      answering.late = late
    },
    loginVariable: (line: string) => {
      login.other = `${line}\n`
    },
    shells: () => spawner.calls.filter((call) => call.command === "/bin/zsh").length,
    runs: () => spawner.calls.filter((call) => call.command.endsWith("/late")).length,
    lookups: () => spawner.calls.filter((call) => call.command === "/bin/sh" && call.args.at(-1) === "late").length,
    pathOf: (command: string) => spawner.calls.findLast((call) => call.command === command)?.env?.["PATH"],
  }
}

describe("harness lookup", () => {
  it.effect("finds a harness installed after vibestd started in a directory only the login shell's PATH has", () => {
    const w = world()

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.isFalse(yield* harness.available("late"))
      assert.deepStrictEqual((yield* harnessGet("late")).status, { type: "missing", message: "late is not on PATH" })

      w.install("/login/bin")
      assert.isTrue(yield* harness.available("late"))
      assert.strictEqual((yield* harnessGet("late")).status.type, "available")
      assert.strictEqual(yield* harness.path, "/login/bin:/bin:/usr/bin")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("runs the version check and the model listing with the PATH the late harness was found on", () => {
    const w = world()
    w.install("/login/bin")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.strictEqual((yield* harness.check("late")).version, "1.2.0")
      assert.strictEqual(w.pathOf("/login/bin/late"), "/login/bin:/bin:/usr/bin")

      const listed = yield* harness.models("late", null)
      assert.deepStrictEqual(
        listed.models.map((m) => m.model),
        ["late-model"],
      )
      assert.strictEqual(w.pathOf("late"), "/login/bin:/bin:/usr/bin")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("lists harnesses that are not installed without starting a login shell once its PATH is known", () => {
    const w = world()

    return Effect.gen(function* () {
      yield* harnessList
      assert.strictEqual(w.shells(), 1)
      assert.strictEqual(w.lookups(), 0)

      yield* harnessList
      yield* harnessList
      assert.strictEqual(w.shells(), 1)
      assert.strictEqual((yield* harnessList)[0]!.status.type, "missing")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("reads the login shell's PATH again when a harness asked for by name is on neither PATH", () => {
    const w = world()

    return Effect.gen(function* () {
      yield* harnessList
      w.loginPath("/bun/bin:/login/bin:/bin")
      w.install("/bun/bin")
      assert.strictEqual((yield* harnessList)[0]!.status.type, "missing")
      assert.strictEqual(w.shells(), 1)

      yield* startable("late", null)
      assert.strictEqual(w.shells(), 2)
      assert.strictEqual((yield* harnessList)[0]!.status.type, "available")
    }).pipe(Effect.provide(w.layer))
  })

  for (const asked of ["late", "absent"])
    it.effect(
      `starts a harness that did not start once the login shell has a newer Node.js and ${asked} is asked for`,
      () => {
        const w = world([{ ...late, id: "absent", binary: "absent" }, late])
        w.install("/usr/bin")
        w.loginPath("/usr/bin:/bin")
        w.answer((_, path) =>
          path.startsWith("/nvm/bin:") ? { stdout: "late 1.2.0\n" } : { stderr: "Node.js v18.19.1\n", exitCode: 1 },
        )

        return Effect.gen(function* () {
          const harness = yield* Harness.Service
          assert.include((yield* Effect.flip(startable("late", null))).message, "late does not start")

          w.loginPath("/nvm/bin:/usr/bin:/bin")
          yield* harnessGet(asked)
          assert.strictEqual((yield* harnessList)[1]!.status.type, "available")
          assert.strictEqual(yield* harness.path, "/nvm/bin:/usr/bin:/bin")
          assert.strictEqual(w.pathOf("/usr/bin/late"), "/nvm/bin:/usr/bin:/bin")

          const [runs, shells] = [w.runs(), w.shells()]
          yield* startable("late", null)
          assert.deepStrictEqual([w.runs(), w.shells()], [runs, shells], "one that starts is not looked at again")
        }).pipe(Effect.provide(w.layer))
      },
    )

  it.effect("starts a harness that was too old once the login shell's PATH has a newer one", () => {
    const w = world()
    w.install("/usr/bin")
    w.answer((file) => ({ stdout: file === "/nvm/bin/late" ? "late 1.2.0\n" : "late 0.9.0\n" }))

    return Effect.gen(function* () {
      assert.include((yield* Effect.flip(startable("late", null))).message, "late 0.9.0 is too old")

      w.loginPath("/nvm/bin:/usr/bin:/bin")
      w.install("/nvm/bin")
      yield* startable("late", null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("looks again at a harness that started once the login shell's PATH has another Node.js", () => {
    const w = world([{ ...late, id: "absent", binary: "absent" }, late])
    w.install("/usr/bin")
    w.loginPath("/usr/bin:/bin")
    w.answer((_, path) =>
      path.startsWith("/old/bin:") ? { stderr: "Node.js v18.19.1\n", exitCode: 1 } : { stdout: "late 1.2.0\n" },
    )

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      yield* startable("late", null)

      w.loginPath("/old/bin:/usr/bin:/bin")
      yield* harnessGet("absent")
      assert.strictEqual(yield* harness.path, "/old/bin:/usr/bin:/bin")
      assert.strictEqual(yield* harness.pathOf("late"), "/usr/bin:/bin", "it opens with the PATH it was checked with")
      assert.strictEqual((yield* harnessList)[1]!.status.type, "outdated")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("answers another variable of the login shell from the one start that read its PATH", () => {
    const w = world()
    w.loginVariable("CLAUDE_CONFIG_DIR=/home/work = claude")

    return Effect.gen(function* () {
      yield* harnessList
      const harness = yield* Harness.Service
      assert.strictEqual(yield* harness.loginEnv("CLAUDE_CONFIG_DIR"), "/home/work = claude")
      assert.isUndefined(yield* harness.loginEnv("CONFIG_DIR"))
      assert.strictEqual(w.shells(), 1)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("lists every harness on the login shell's PATH that a lookup of a missing one read again", () => {
    const w = world([{ ...late, id: "absent", binary: "absent" }, late])

    return Effect.gen(function* () {
      yield* harnessList
      w.loginPath("/bun/bin:/bin")
      w.install("/bun/bin")

      assert.strictEqual((yield* harnessGet("absent")).status.type, "missing")
      assert.strictEqual((yield* harnessList)[1]!.status.type, "available")
      assert.strictEqual(w.shells(), 2)
    }).pipe(Effect.provide(w.layer))
  })
})
