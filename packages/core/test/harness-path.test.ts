import { assert, describe, it } from "@effect/vitest"
import { pathsLayer } from "@vibest/core/fakes/files"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness, harnessGet, harnessList, startable } from "@vibest/core/harness"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, Fiber, Layer, Path } from "effect"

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

const other: HarnessPlugin.HarnessDefinition = { ...late, id: "other", binary: "other" }

const world = (definitions: ReadonlyArray<HarnessPlugin.HarnessDefinition> = [late], startedWith = "/usr/bin:/bin") => {
  const files = new Map<string, number>([
    ["/shipped/late", 0],
    ["/shipped/other", 0],
  ])

  const links = new Map<string, string>()
  const login = { path: "/login/bin:/bin", other: "" }
  const versions = new Map<string, string>()
  const needs = { node: "" }

  const spawner = FakeSpawner.make((call) => {
    if (call.command === "/bin/zsh") return { stdout: `welcome banner\nHOME=/home\n${login.other}PATH=${login.path}\n` }

    const version = versions.get(call.command)
    const onPath = String(call.env?.["PATH"] ?? "")

    if (version !== undefined)
      return version === "" || !onPath.startsWith(needs.node)
        ? { stderr: "Node.js v18.19.1\n", exitCode: 1 }
        : { stdout: `version ${version}\n` }

    if (call.command === "late") return { stdout: "late-model\n" }

    const file = `/${call.args.at(-1)}`
    const found = onPath.split(":").find((dir) => files.has(`${dir}${file}`))

    return found === undefined ? { exitCode: 1 } : { stdout: `${found}${file}\n` }
  })

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer(definitions)),
    Layer.provideMerge(Layer.effect(Layout, Layout.make("/home/vibest"))),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => ({ harnesses: "/shipped" }))),
    Layer.provideMerge(Layer.mergeAll(spawner.layer, pathsLayer(files, links), Path.layer)),
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", PATH: startedWith, SHELL: "/bin/zsh" })),
    ),
  )

  return {
    layer,
    install: (dir: string, version = "1.2.0", binary = "late") => {
      files.set(`${dir}/${binary}`, 0)
      versions.set(`${dir}/${binary}`, version)
    },
    installNode: (dir: string) => files.set(`${dir}/node`, 0),
    needNode: (dir: string) => {
      needs.node = `${dir}:`
    },
    link: (dir: string, real: string) => {
      for (const binary of ["node", "late"]) links.set(`${dir}/${binary}`, `${real}/${binary}`)
    },
    loginPath: (path: string) => {
      login.path = path
    },
    loginVariable: (line: string) => {
      login.other = `${line}\n`
    },
    shells: () => spawner.calls.filter((call) => call.command === "/bin/zsh").length,
    runs: () => spawner.calls.filter((call) => call.command.endsWith("/late")).length,
    lookups: () => spawner.calls.filter((call) => call.command === "/bin/sh" && call.args.at(-1) === "late").length,
    pathOf: (command: string) => spawner.calls.findLast((call) => call.command === command)?.env?.["PATH"],
    askedWith: () => spawner.calls.filter((call) => call.command === "/bin/zsh").map((call) => call.env),
  }
}

const startedOn = Effect.gen(function* () {
  yield* startable("late", null)
  const harness = yield* Harness.Service
  const path = yield* harness.path
  yield* Fiber.join(yield* harness.followLoginShell("late"))

  return path
})

describe("harness lookup", () => {
  it.effect("finds a harness installed after vibestd started in a directory only the login shell's PATH has", () => {
    const w = world()

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.isFalse(yield* harness.available("late"))
      assert.deepStrictEqual((yield* harnessGet("late")).status, { type: "missing", message: "late is not on PATH" })
      assert.strictEqual(yield* harness.path, "/usr/bin:/bin")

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
      assert.strictEqual((yield* harness.lookUp("late")).version, "1.2.0")
      assert.strictEqual(w.pathOf("/login/bin/late"), "/login/bin:/bin:/usr/bin")

      const listed = yield* harness.models("late", null)
      assert.deepStrictEqual(
        listed.models.map((m) => m.model),
        ["late-model"],
      )
      assert.strictEqual(w.pathOf("late"), "/login/bin:/bin:/usr/bin")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("lists harnesses that are missing or too old without starting a login shell", () => {
    const w = world([late, other])
    w.install("/usr/bin", "0.9.0", "other")

    return Effect.gen(function* () {
      const [first, second] = yield* harnessList
      assert.strictEqual(first?.status.type, "missing")
      assert.strictEqual(second?.status.type, "outdated")
      assert.strictEqual(w.shells(), 0)
      assert.strictEqual(w.lookups(), 0)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("reads the login shell's PATH again when a harness asked for by name is on neither PATH", () => {
    const w = world()

    return Effect.gen(function* () {
      yield* harnessGet("late")
      w.loginPath("/bun/bin:/login/bin:/bin")
      w.install("/bun/bin")
      assert.strictEqual((yield* harnessList)[0]!.status.type, "missing")
      assert.strictEqual(w.shells(), 1)

      yield* startable("late", null)
      assert.strictEqual(w.shells(), 2)
      assert.strictEqual((yield* harnessList)[0]!.status.type, "available")
    }).pipe(Effect.provide(w.layer))
  })

  for (const [why, version] of [
    ["is too old", "0.9.0"],
    ["does not start", ""],
  ] as const)
    it.effect(`asks the login shell again, without vibestd's own PATH, when the harness it found ${why}`, () => {
      const w = world()
      w.install("/usr/bin", version)

      return Effect.gen(function* () {
        const harness = yield* Harness.Service
        w.loginPath("/node24/bin:/bin")
        w.install("/node24/bin")

        assert.strictEqual((yield* harnessGet("late")).version, "1.2.0")
        assert.strictEqual(yield* harness.path, "/node24/bin:/bin:/usr/bin")
        assert.deepStrictEqual(w.askedWith(), [{ PATH: undefined }])

        yield* startable("late", null)
        yield* harnessGet("late")
        assert.strictEqual(w.shells(), 1)
      }).pipe(Effect.provide(w.layer))
    })

  for (const asked of ["late", "absent"])
    it.effect(
      `starts a harness that did not start once the login shell has a newer Node.js and ${asked} is asked for`,
      () => {
        const w = world([{ ...late, id: "absent", binary: "absent" }, late])
        w.install("/usr/bin")
        w.needNode("/nvm/bin")
        w.loginPath("/usr/bin:/bin")

        return Effect.gen(function* () {
          assert.include((yield* Effect.flip(startable("late", null))).message, "late does not start")

          w.installNode("/nvm/bin")
          w.loginPath("/nvm/bin:/usr/bin:/bin")
          yield* harnessGet(asked)
          assert.strictEqual((yield* harnessList)[1]!.status.type, "available")
          assert.strictEqual(yield* (yield* Harness.Service).path, "/nvm/bin:/usr/bin:/bin")
          assert.strictEqual(w.pathOf("/usr/bin/late"), "/nvm/bin:/usr/bin:/bin")

          const [runs, shells] = [w.runs(), w.shells()]
          yield* startable("late", null)
          assert.deepStrictEqual([w.runs(), w.shells()], [runs, shells], "one that starts is not looked at again")
        }).pipe(Effect.provide(w.layer))
      },
    )

  it.effect("names the old harness when the login shell has no other", () => {
    const w = world()
    w.install("/usr/bin", "0.9.0")

    return Effect.gen(function* () {
      assert.include((yield* Effect.flip(startable("late", null))).message, "late 0.9.0 is too old")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("keeps the PATH while the login shell's would leave the harness asked for or another one too old", () => {
    const w = world([late, other], "/node24/bin:/usr/bin:/bin")
    w.installNode("/node24/bin")
    w.install("/node24/bin")
    w.install("/usr/bin", "0.9.0", "other")
    w.loginPath("/node20/bin:/usr/bin:/bin")
    w.installNode("/node20/bin")
    w.install("/node20/bin", "0.9.0")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      yield* startable("late", null)
      assert.strictEqual((yield* harnessGet("other")).status.type, "outdated")
      assert.strictEqual(yield* harness.path, "/node24/bin:/usr/bin:/bin")

      w.install("/node20/bin", "1.2.0", "other")
      assert.strictEqual((yield* harnessGet("other")).status.type, "outdated")
      assert.strictEqual(yield* harness.path, "/node24/bin:/usr/bin:/bin")
      yield* startable("late", null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("finds a missing harness on the login shell's PATH and leaves the others where they are", () => {
    const w = world([late, other], "/node24/bin:/usr/bin:/bin")
    w.installNode("/node24/bin")
    w.install("/node24/bin")
    w.loginPath("/node20/bin:/usr/bin:/bin")
    w.installNode("/node20/bin")
    w.install("/node20/bin", "0.9.0")
    w.install("/node20/bin", "1.2.0", "other")

    return Effect.gen(function* () {
      yield* startable("late", null)
      yield* startable("other", null)
      assert.strictEqual(yield* (yield* Harness.Service).path, "/node24/bin:/usr/bin:/bin:/node20/bin")
      yield* startable("late", null)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("starts a harness that is new enough without asking the login shell", () => {
    const w = world()
    w.install("/usr/bin")

    return Effect.gen(function* () {
      yield* startable("late", null)
      assert.strictEqual(w.shells(), 0)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("has the login shell's new Node.js from the second start on, though the old one was good enough", () => {
    const w = world([late], "/node22/bin:/usr/bin:/bin")
    w.loginPath("/node22/bin:/usr/bin:/bin")
    w.installNode("/node22/bin")
    w.install("/node22/bin")

    return Effect.gen(function* () {
      assert.strictEqual(yield* startedOn, "/node22/bin:/usr/bin:/bin")

      w.loginPath("/node24/bin:/usr/bin:/bin")
      w.installNode("/node24/bin")
      w.install("/node24/bin")
      assert.strictEqual(yield* startedOn, "/node22/bin:/usr/bin:/bin")
      assert.strictEqual(yield* startedOn, "/node24/bin:/usr/bin:/bin:/node22/bin")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("follows a changed Node.js though a harness that stays too old asked the login shell first", () => {
    const w = world([late, other], "/node22/bin:/usr/bin:/bin")
    w.loginPath("/node22/bin:/usr/bin:/bin")
    w.installNode("/node22/bin")
    w.install("/node22/bin")
    w.install("/usr/bin", "0.9.0", "other")

    return Effect.gen(function* () {
      yield* startedOn

      w.loginPath("/node24/bin:/usr/bin:/bin")
      w.installNode("/node24/bin")
      w.install("/node24/bin", "0.9.0")
      assert.strictEqual((yield* harnessGet("other")).status.type, "outdated")
      yield* startedOn
      assert.strictEqual(yield* startedOn, "/node22/bin:/usr/bin:/bin")

      w.install("/node24/bin")
      yield* startedOn
      assert.strictEqual(yield* startedOn, "/node24/bin:/usr/bin:/bin:/node22/bin")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("keeps the Node.js vibestd was started with while the login shell's own stays the same", () => {
    const w = world([late], "/node24/bin:/usr/bin:/bin")
    w.loginPath("/node22/bin:/usr/bin:/bin")
    w.installNode("/node22/bin")
    w.installNode("/node24/bin")
    w.install("/usr/bin")

    return Effect.gen(function* () {
      for (let start = 0; start < 3; start++) assert.strictEqual(yield* startedOn, "/node24/bin:/usr/bin:/bin")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("follows a tool that gives every shell a folder of its own only when the Node.js in it is another", () => {
    const w = world([late], "/fnm/shell0/bin:/bin")
    let shells = 0

    const chosen = (node: string) => {
      const dir = `/fnm/shell${shells++}/bin`
      w.installNode(dir)
      w.install(dir)
      w.link(dir, `/fnm/${node}/bin`)
      w.loginPath(`${dir}:/bin`)
    }

    const paths = (nodes: ReadonlyArray<string>) =>
      Effect.forEach(nodes, (node) =>
        Effect.andThen(
          Effect.sync(() => chosen(node)),
          startedOn,
        ),
      )

    chosen("node22")

    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* paths(["node22", "node22", "node24", "node24", "node26", "node26"]), [
        "/fnm/shell0/bin:/bin",
        "/fnm/shell0/bin:/bin",
        "/fnm/shell0/bin:/bin",
        "/fnm/shell3/bin:/bin:/fnm/shell0/bin",
        "/fnm/shell3/bin:/bin:/fnm/shell0/bin",
        "/fnm/shell5/bin:/bin:/fnm/shell0/bin",
      ])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("asks the login shell once for starts that come while it is asked", () => {
    const w = world()

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      const starts = yield* Effect.all([harness.followLoginShell("late"), harness.followLoginShell("late")])
      yield* Effect.forEach(starts, (start) => Fiber.join(start))
      assert.strictEqual(w.shells(), 1)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("answers another variable of the login shell from the one start that read its PATH", () => {
    const w = world()
    w.loginVariable("CLAUDE_CONFIG_DIR=/home/work = claude")

    return Effect.gen(function* () {
      yield* harnessGet("late")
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
      assert.strictEqual(w.shells(), 1)
    }).pipe(Effect.provide(w.layer))
  })
})
