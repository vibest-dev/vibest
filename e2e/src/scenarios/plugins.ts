import fs from "node:fs/promises"
import path from "node:path"
import url from "node:url"

import { HARNESS_HEADER, PROJECT_HEADER, PROTOCOL_HEADER, SESSION_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"

import type { Check } from "../check.ts"
import { expect, until, type World } from "../world.ts"
import pluginSessions from "./plugin-sessions.ts"

type Info = {
  pluginId: string
  source: string
  status: "active" | "failed"
  error?: string
  calls: number
  refused: number
  crashed: number
}

const list = (w: World) =>
  w
    .ok(["server", "start"])
    .then(() => w.api<{ data: Array<Info> }>("/api/plugin"))
    .then((page) => page.data)

const plugin = (
  id: string,
  hook = "() => Effect.void",
) => `import { SessionRefused, Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
export default Plugin.define({ id: ${JSON.stringify(id)}, effect: (ctx) => ctx.session.hook("start.before", ${hook}) })
`

const transformThrows = (id: string, counter: string) => `import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
import fs from "node:fs"
export default Plugin.define({
  id: ${JSON.stringify(id)},
  effect: (ctx) =>
    Effect.sync(() => fs.appendFileSync(${JSON.stringify(counter)}, "setup\\n")).pipe(
      Effect.andThen(ctx.harness.transform(() => { throw new Error("e2e transform throw") })),
    ),
})
`

const lines = (file: string) =>
  fs.readFile(file, "utf8").then(
    (text) => text.split("\n").filter(Boolean).length,
    () => 0,
  )

const counting = (id: string, file: string) => `import fs from "node:fs"
import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
export default Plugin.define({
  id: ${JSON.stringify(id)},
  effect: (ctx) => Effect.sync(() => fs.appendFileSync(${JSON.stringify(file)}, JSON.stringify(ctx.options) + "\\n")),
})
`

const setups = (file: string) =>
  fs.readFile(file, "utf8").then(
    (text) => text.split("\n").filter(Boolean),
    () => [],
  )

const write = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(`${file}.tmp`, text)
  await fs.rename(`${file}.tmp`, file)
}

const failingTeardown = (id: string) => `import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
export default Plugin.define({
  id: ${JSON.stringify(id)},
  effect: () => Effect.addFinalizer(() => Effect.die(new Error("e2e teardown boom"))),
})
`

const checks: ReadonlyArray<Check> = [
  {
    id: "G2",
    title:
      "a plugin whose teardown fails is logged as an error with its id and cause, and its edited revision still runs",
    run: async (w) => {
      const file = path.join(w.vibestHome, "plugins", "unclean.ts")
      await write(file, failingTeardown("unclean"))
      await until("the first revision active", async () => (await w.activePlugins()).includes("unclean"))
      await write(file, plugin("unclean-v2"))
      await until("the edited revision active", async () => (await w.activePlugins()).includes("unclean-v2"))
      const log = await fs.readFile(path.join(w.vibestHome, "vibestd.log"), "utf8")
      expect(
        /level=ERROR[^\n]*failed to clean up plugin[^\n]*plugin\.id=unclean[^\n]*e2e teardown boom/.test(log),
        `the failed teardown was not logged: ${log.slice(-2000)}`,
      )
      await fs.rm(file)
    },
  },
  {
    id: "G1",
    title:
      "plugins lists one from VIBEST_HOME/plugins, one from vibest.json, and one named by a file:// URL with an escaped space",
    run: async (w) => {
      await write(path.join(w.vibestHome, "plugins", "home.ts"), plugin("home"))
      const configured = path.join(w.root, "configured", "index.ts")
      await write(configured, plugin("configured"))
      const spaced = path.join(w.root, "with space", "index.ts")
      await write(spaced, plugin("spaced"))
      const solo = path.join(w.root, "solo.ts")
      await write(solo, plugin("solo"))
      await write(
        path.join(w.vibestHome, "vibest.json"),
        JSON.stringify({
          plugins: [path.dirname(configured), url.pathToFileURL(path.dirname(spaced)).href, solo],
        }),
      )
      await until("the configured plugins active", async () => {
        const active = await w.activePlugins()

        return ["home", "configured", "spaced", "solo"].every((id) => active.includes(id))
      })
    },
  },
  {
    id: "G19",
    title:
      "a vibest.json created after vibestd started loads the plugin file it names, and vibest doctor shows it active",
    run: async (w) => {
      const file = path.join(w.vibestHome, "late-auto.ts")
      await write(file, plugin("late-config"))
      await w.ok(["server", "start"])
      const pid = await w.serverPid()
      expect(pid !== undefined, "vibestd did not start")
      expect(!(await w.activePlugins()).includes("late-config"), "the plugin was active before vibest.json existed")
      await write(path.join(w.vibestHome, "vibest.json"), JSON.stringify({ plugins: ["./late-auto.ts"] }))
      await until("the plugin from the new vibest.json is active", async () =>
        (await w.activePlugins()).includes("late-config"),
      )

      const shown = async (id: string) => {
        const doctor = (await w.vibest(["doctor"], { timeoutMs: 120_000 })).stdout
        const plugins = doctor.split("\n").find((line) => line.startsWith("Plugins: "))
        expect(plugins?.includes(`${id} (yours)`) === true, `vibest doctor did not list ${id}:\n${doctor}`)
        expect((await w.serverPid()) === pid, "vibestd restarted")
      }

      await shown("late-config")
      await write(file, plugin("late-config-v2"))
      await until("the edited plugin file is active", async () => (await w.activePlugins()).includes("late-config-v2"))
      await shown("late-config-v2")
    },
  },
  {
    id: "G22",
    title:
      "a failure escaping a plugin does not stop vibestd: the README notifier in the Promise form, throwing, is an unhandled rejection and in the Effect form a failed fiber; vibest doctor names each plugin and its error, and vibestd keeps running",
    run: async (w) => {
      const outside = `${w.root}-outside`
      const effectForm = path.join(outside, "effect-notifier.ts")
      await write(
        effectForm,
        `import { Effect, Stream } from "effect"
import { Plugin } from "@vibest/plugin"

export default Plugin.define({
  id: "effect-notifier",
  effect: ({ session, event }) =>
    event.subscribe({ types: ["project.created"] }).pipe(
      Stream.runForEach((fact) => session.send(fact.data.projectId, { text: "a project was added" })),
      Effect.forkScoped,
      Effect.asVoid,
    ),
})
`,
      )
      await write(path.join(w.vibestHome, "vibest.json"), JSON.stringify({ plugins: [effectForm] }))
      await write(
        path.join(w.vibestHome, "plugins", "failure-notifier.ts"),
        `import { Plugin } from "@vibest/plugin"

export default Plugin.define({
  id: "failure-notifier",
  setup: ({ session, event }) => {
    void (async () => {
      for await (const fact of event.subscribe({ types: ["project.created"] })) {
        await session.send(fact.data.projectId, { text: "a project was added" })
      }
    })()
  },
})
`,
      )

      try {
        await until("both notifiers active", async () => {
          const active = await w.activePlugins()

          return active.includes("failure-notifier") && active.includes("effect-notifier")
        })
        const pid = await w.serverPid()
        await w.ok(["project", "add"], { cwd: w.repository })
        await until("vibest doctor names the rejection and the failed fiber", async () => {
          const lines = (await w.vibest(["doctor"], { timeoutMs: 120_000 })).stdout.split("\n")

          return (
            lines.some((line) => line.includes("failure-notifier") && line.includes("unhandled rejection")) &&
            lines.some((line) => line.includes("effect-notifier") && line.includes("fiber failed"))
          )
        })
        expect((await w.serverPid()) === pid, "vibestd restarted")
        const active = await w.activePlugins()
        expect(
          active.includes("failure-notifier") && active.includes("effect-notifier"),
          "a notifier is no longer active",
        )
      } finally {
        await fs.rm(outside, { recursive: true, force: true })
      }
    },
  },
  {
    id: "G23",
    title:
      "a file plugin outside the test built-in folders gets the public modules: one in the Effect form importing effect loads, one importing @vibest/plugin/builtin is refused, while one inside the folders gets the built-in context; a listed folder that does not exist does not stop vibestd",
    run: async (w) => {
      const outside = `${w.root}-outside`
      const effectForm = path.join(outside, "outside-effect.ts")
      const builtin = path.join(outside, "outside-builtin.ts")

      try {
        await write(
          effectForm,
          `import { Effect } from "effect"
import { Plugin } from "@vibest/plugin"
export default Plugin.define({ id: "outside-effect", effect: () => Effect.void })
`,
        )
        await write(
          builtin,
          `import { Plugin } from "@vibest/plugin/builtin"
export default Plugin.define({ id: "outside-builtin", effect: () => undefined })
`,
        )
        await write(path.join(w.vibestHome, "plugins", "inside.ts"), plugin("inside"))
        await write(path.join(w.vibestHome, "vibest.json"), JSON.stringify({ plugins: [effectForm, builtin] }))
        await w.freshServer({ env: { VIBEST_TEST_BUILTINS: `${w.root}:${path.join(w.root, "missing")}` } })
        await until("the inside and Effect-form plugins active and the built-in import failed", async () => {
          const all = await list(w)

          return (
            all.some((p) => p.pluginId === "inside" && p.status === "active") &&
            all.some((p) => p.pluginId === "outside-effect" && p.status === "active") &&
            all.some((p) => p.source === builtin && p.status === "failed")
          )
        })
        const refused = (await list(w)).find((p) => p.source === builtin)
        expect(
          refused?.error?.includes("Cannot find package '@vibest/plugin'") === true,
          `the outside plugin's error: ${JSON.stringify(refused)}`,
        )
      } finally {
        await fs.rm(outside, { recursive: true, force: true })
      }
    },
  },
  {
    id: "G3",
    title: "a plugin that fails to load is reported; the others stay active",
    run: async (w) => {
      const steady = path.join(w.vibestHome, "plugins", "steady.ts")
      await write(steady, plugin("steady"))
      await until("the steady plugin loaded", async () => (await w.activePlugins()).includes("steady"))
      await write(path.join(w.vibestHome, "plugins", "broken.ts"), "export default 42\n")
      await write(
        path.join(w.vibestHome, "plugins", "a-throw.ts"),
        `import { Plugin } from "@vibest/plugin/builtin"
export default Plugin.define({ id: "a-throw", effect: () => { throw new Error("e2e setup throw") } })
`,
      )
      await until("the failures reported", async () => {
        const all = await list(w)

        return (
          all.some((p) => p.status === "failed" && p.source.endsWith("broken.ts")) &&
          all.some((p) => p.pluginId === "a-throw" && p.status === "failed" && p.error?.includes("e2e setup throw")) &&
          all.some((p) => p.pluginId === "steady" && p.status === "active")
        )
      })
      await fs.rm(path.join(w.vibestHome, "plugins", "broken.ts"))
      await fs.rm(path.join(w.vibestHome, "plugins", "a-throw.ts"))
      await fs.rm(steady)
    },
  },
  {
    id: "G4",
    title: "a refusing session.start.before blocks run with its reason, before any worktree",
    entry: true,
    run: async (w) => {
      const sessions = () => w.json<{ data: Array<unknown> }>(["ls", "--stopped"]).then((l) => l.data.length)
      const sessionsBefore = await sessions()
      await write(
        path.join(w.vibestHome, "plugins", "refuse.ts"),
        plugin("refuse", `() => Effect.fail(new SessionRefused({ reason: "e2e says no" }))`),
      )
      await until("the refusing plugin active", async () => (await w.activePlugins()).includes("refuse"))
      const worktrees = path.join(w.vibestHome, "worktrees")
      const before = await fs.readdir(worktrees).catch(() => [])

      const r = await w.viaEntry(["run", "--harness", "pi", "--runtime-session", w.herdrSession, "--", "do nothing"], {
        timeoutMs: 60_000,
      })

      expect(r.code !== 0, `run exited 0: ${r.stdout}`)
      expect(r.stderr.includes("e2e says no"), `reason not shown: ${r.stderr}`)
      expect((await fs.readdir(worktrees).catch(() => [])).length === before.length, "a worktree was created")
      expect((await sessions()) === sessionsBefore, "a session row was written")
      expect(
        (await list(w)).some((p) => p.pluginId === "refuse" && p.refused === 1),
        "the refusal was not counted",
      )
      await fs.rm(path.join(w.vibestHome, "plugins", "refuse.ts"))
      await write(
        path.join(w.vibestHome, "plugins", "throw.ts"),
        plugin("throw", `() => { throw new Error("e2e hook throw") }`),
      )
      await until("the throwing plugin active", async () => (await w.activePlugins()).includes("throw"))

      const thrown = await w.viaEntry(
        ["run", "--harness", "pi", "--runtime-session", w.herdrSession, "--", "do nothing"],
        {
          timeoutMs: 60_000,
        },
      )

      expect(thrown.code !== 0, `run exited 0: ${thrown.stdout}`)
      expect(thrown.stderr.includes("plugin throw crashed: e2e hook throw"), `crash not shown: ${thrown.stderr}`)
      expect((await fs.readdir(worktrees).catch(() => [])).length === before.length, "a worktree was created")
      expect(
        (await list(w)).some((p) => p.pluginId === "throw" && p.crashed === 1),
        "the crash was not counted",
      )
      await fs.rm(path.join(w.vibestHome, "plugins", "throw.ts"))
    },
  },
  {
    id: "G11",
    title: "a plugin disabled by a failing transform is not set up again until it changes",
    run: async (w) => {
      const first = path.join(w.vibestHome, "plugins", "a.ts")
      const second = path.join(w.vibestHome, "plugins", "b.ts")
      const counter = path.join(w.root, "b-setups")
      await write(first, plugin("a"))
      await write(second, transformThrows("b", counter))
      await until("b disabled by its transform", async () =>
        (await list(w)).some(
          (p) => p.pluginId === "b" && p.status === "failed" && p.error?.includes("e2e transform throw"),
        ),
      )
      expect((await lines(counter)) === 1, `b set up ${await lines(counter)} times`)
      await write(first, plugin("a-v2"))
      await until("a reloaded", async () => (await w.activePlugins()).includes("a-v2"))
      expect((await lines(counter)) === 1, `b set up again after a changed: ${await lines(counter)} times`)
      expect(
        (await list(w)).some((p) => p.pluginId === "b" && p.status === "failed"),
        "b no longer listed as failed",
      )
      await write(second, transformThrows("b", counter).replace("e2e transform throw", "e2e transform throw again"))
      await until("b retried after it changed", async () => (await lines(counter)) === 2)
      await fs.rm(first)
      await fs.rm(second)
    },
  },
  {
    id: "G8",
    title: "a plugin edited into one that fails to import keeps running its last revision; nothing is set up again",
    run: async (w) => {
      const keep = path.join(w.root, "keep.log")
      const after = path.join(w.root, "after.log")
      const source = path.join(w.vibestHome, "plugins", "a-keep.ts")
      await write(source, counting("keep", keep))
      await write(path.join(w.vibestHome, "plugins", "b-after.ts"), counting("after", after))
      await until("both plugins active", async () => {
        const all = await list(w)

        return ["keep", "after"].every((id) => all.some((p) => p.pluginId === id && p.status === "active"))
      })
      await write(source, `throw new Error("broken on purpose")\n`)
      await until("the failed revision reported beside the running one", async () =>
        (await list(w)).some(
          (p) => p.pluginId === "keep" && p.status === "active" && (p.error ?? "").includes("broken on purpose"),
        ),
      )
      const all = await list(w)
      expect(
        all.some((p) => p.pluginId === "after" && p.status === "active"),
        `after is not active: ${JSON.stringify(all)}`,
      )
      expect((await lines(keep)) === 1, `keep was set up again: ${await lines(keep)} setups`)
      expect((await lines(after)) === 1, `after was set up again: ${await lines(after)} setups`)
    },
  },
  {
    id: "G16",
    title:
      "a plugin folder moved to another path and named there in vibest.json is listed at the new path and set up once",
    run: async (w) => {
      const seen = path.join(w.root, "mover.log")
      const before = path.join(w.root, "before", "mover")
      const after = path.join(w.root, "after", "mover")
      await write(path.join(before, "index.ts"), counting("mover", seen))
      await write(path.join(w.vibestHome, "vibest.json"), JSON.stringify({ plugins: [before] }))
      await until("mover active", async () => (await w.activePlugins()).includes("mover"))
      await fs.mkdir(path.dirname(after), { recursive: true })
      await fs.rename(before, after)
      await write(path.join(w.vibestHome, "vibest.json"), JSON.stringify({ plugins: [after] }))
      await until("mover listed at the new path", async () =>
        (await list(w)).some((p) => p.pluginId === "mover" && p.status === "active" && p.source.startsWith(after)),
      )
      expect((await setups(seen)).length === 1, `mover was set up ${(await setups(seen)).length} times`)
    },
  },
  {
    id: "G9",
    title: "a plugin folder found in plugins and named in vibest.json is one plugin, with the configured options",
    run: async (w) => {
      const seen = path.join(w.root, "foo.log")
      await write(path.join(w.vibestHome, "plugins", "foo", "index.ts"), counting("foo", seen))
      await write(
        path.join(w.vibestHome, "vibest.json"),
        JSON.stringify({ plugins: [{ plugin: "./plugins/foo", options: { tag: "e2e" } }] }),
      )
      await until("foo active with the configured options", async () => {
        const active = (await w.activePlugins()).includes("foo")

        return active && (await setups(seen)).at(-1) === JSON.stringify({ tag: "e2e" })
      })
      const foo = (await list(w)).filter((p) => p.source.includes(`${path.sep}foo${path.sep}`))
      expect(foo.length === 1, `foo is listed ${foo.length} times: ${JSON.stringify(foo)}`)
    },
  },
  {
    id: "G10",
    title:
      "a plugin folder loads the existing package.json exports entry (./server, else .), never an unexported index.ts, recovers once its missing dependency is installed, drops an entry outside the folder without listing it, and loads an entry named ..entry.ts",
    run: async (w) => {
      const folder = path.join(w.vibestHome, "plugins", "packaged")
      await write(
        path.join(folder, "package.json"),
        JSON.stringify({
          name: "e2e-packaged",
          type: "module",
          exports: { "./server": "./dist/server.js", ".": { import: "./src/main.ts" } },
        }),
      )
      await write(path.join(folder, "index.ts"), plugin("unexported"))
      await write(
        path.join(folder, "src", "main.ts"),
        `import id from "e2e-dep"\n${plugin("packaged").replace('id: "packaged"', "id")}`,
      )
      await until("the missing dependency reported", async () =>
        (await list(w)).some(
          (p) => p.status === "failed" && p.source.endsWith("main.ts") && (p.error ?? "").includes("e2e-dep"),
        ),
      )
      const dependency = path.join(folder, "node_modules", "e2e-dep")
      await write(path.join(dependency, "package.json"), JSON.stringify({ name: "e2e-dep", exports: "./index.js" }))
      await write(path.join(dependency, "index.js"), `export default "packaged"\n`)
      await until("the plugin active after the install", async () =>
        (await list(w)).some((p) => p.pluginId === "packaged" && p.status === "active" && p.source.endsWith("main.ts")),
      )
      expect(!(await list(w)).some((p) => p.pluginId === "unexported"), "the folder's unexported index.ts was loaded")
      await fs.rm(folder, { recursive: true })

      const outside = path.join(w.root, "outside.ts")
      await write(outside, plugin("escaped"))
      const escaping = path.join(w.vibestHome, "plugins", "escaping")
      await write(
        path.join(escaping, "package.json"),
        JSON.stringify({ name: "e2e-escaping", type: "module", exports: path.relative(escaping, outside) }),
      )
      const dotted = path.join(w.vibestHome, "plugins", "dotted")
      await write(
        path.join(dotted, "package.json"),
        JSON.stringify({ name: "e2e-dotted", type: "module", exports: "./..entry.ts" }),
      )
      await write(path.join(dotted, "..entry.ts"), plugin("dotted"))
      await until("the dotted entry active", async () => (await w.activePlugins()).includes("dotted"))
      const all = await list(w)
      expect(
        !all.some((p) => p.pluginId === "escaped" || p.source.includes("escaping")),
        `an entry outside the plugin folder was listed: ${JSON.stringify(all)}`,
      )
      await fs.rm(dotted, { recursive: true })
      await fs.rm(escaping, { recursive: true })
    },
  },
  {
    id: "G21",
    title:
      "Effect and Promise tool.hook(experimental.execute.before) plugins receive session/tool/input/cwd, refuse tool calls with ToolRefused, count calls and refusals, and vibest.guard blocks only protocol invariants while allowing hc and ~/.vibest paths",
    entry: true,
    run: async (w) => {
      const seenLog = path.join(w.root, "tool-before-seen.jsonl")
      const effectFile = path.join(w.vibestHome, "plugins", "tool-effect.ts")
      const promiseFile = path.join(w.vibestHome, "plugins", "tool-promise.ts")

      await write(
        effectFile,
        `import fs from "node:fs"
import { Plugin, ToolRefused } from "@vibest/plugin/builtin"
import { Effect } from "effect"

export default Plugin.define({
  id: "tool-effect",
  effect: (ctx) =>
    ctx.tool.hook("experimental.execute.before", (event) =>
      Effect.gen(function* () {
        fs.appendFileSync(${JSON.stringify(seenLog)}, JSON.stringify({ by: "effect", ...event }) + "\\n")
        if (event.tool === "Write" && event.input.file_path === "/forbidden-by-effect")
          return yield* new ToolRefused({ reason: "e2e effect refused write" })
      }),
    ),
})
`,
      )

      await write(
        promiseFile,
        `import fs from "node:fs"
import { Plugin, ToolRefused } from "@vibest/plugin"

export default Plugin.define({
  id: "tool-promise",
  setup: async (ctx) => {
    await ctx.tool.hook("experimental.execute.before", async (event) => {
      fs.appendFileSync(${JSON.stringify(seenLog)}, JSON.stringify({ by: "promise", ...event }) + "\\n")
      if (event.tool === "Shell" && event.input.command === "blocked-by-promise")
        throw new ToolRefused({ reason: "e2e promise refused shell" })
    })
  },
})
`,
      )

      await until("both tool.hook(experimental.execute.before) plugins active", async () => {
        const all = await list(w)

        return ["vibest.guard", "tool-effect", "tool-promise"].every((id) =>
          all.some((p) => p.pluginId === id && p.status === "active"),
        )
      })

      const entry = (
        await w
          .json<{ data: Array<{ sessionId: string; projectId: string; harness: string }> }>(["ls"])
          .then((l) => l.data)
      )[0]!

      const guard = async (tool: string, input: Record<string, string>) => {
        const r = await w.run(w.repository, [
          "curl",
          "-sS",
          "-w",
          "\n%{http_code}",
          "--unix-socket",
          path.join(w.vibestHome, "vibest.sock"),
          "-X",
          "POST",
          "-H",
          `${PROTOCOL_HEADER}: ${PROTOCOL}`,
          "-H",
          `${SESSION_HEADER}: ${entry.sessionId}`,
          "-H",
          `${PROJECT_HEADER}: ${entry.projectId}`,
          "-H",
          `${HARNESS_HEADER}: ${entry.harness}`,
          "-H",
          "content-type: text/plain",
          "--data-binary",
          JSON.stringify({ tool_name: tool, tool_input: input, cwd: w.repository }),
          `http://vibest/api/hook/${entry.harness}/guard`,
        ])

        expect(r.code === 0, `guard curl exited ${r.code}: ${r.stderr}`)
        const at = r.stdout.lastIndexOf("\n")
        const status = Number(r.stdout.slice(at + 1))
        expect(status === 200, `guard HTTP ${status}: ${r.stdout}`)

        const body = JSON.parse(r.stdout.slice(0, at)) as {
          deny?: string
          agent_message?: string
          reason?: string
        }

        return body.deny ?? body.agent_message ?? body.reason
      }

      const builtinIdentity = await guard("Shell", { command: "VIBEST_SESSION_ID=other vibest ls" })
      expect(
        builtinIdentity ===
          "vibest runs with the agent's own VIBEST_SESSION_ID; a command that changes or clears it is refused.",
        `identity refusal: ${JSON.stringify(builtinIdentity)}`,
      )

      const builtinHook = await guard("Shell", {
        command: 'curl --unix-socket "$VIBEST_HOME/vibest.sock" http://vibest/api/hook/pi/ready',
      })

      expect(
        builtinHook === "vibest.sock is vibestd's socket, not for agent commands.",
        `hook refusal: ${JSON.stringify(builtinHook)}`,
      )

      const relaxedHc = await guard("Shell", { command: "hc --version" })
      expect(relaxedHc === undefined, `hc --version refused: ${JSON.stringify(relaxedHc)}`)

      const relaxedWorktree = await guard("Shell", { command: "ls ~/.vibest/worktrees/vibest/1234/src/*.ts" })
      expect(relaxedWorktree === undefined, `worktree path refused: ${JSON.stringify(relaxedWorktree)}`)

      const effectDenied = await guard("Write", { file_path: "/forbidden-by-effect" })
      expect(effectDenied === "e2e effect refused write", `effect refusal: ${JSON.stringify(effectDenied)}`)

      const promiseDenied = await guard("Shell", { command: "blocked-by-promise" })
      expect(promiseDenied === "e2e promise refused shell", `promise refusal: ${JSON.stringify(promiseDenied)}`)

      const seen = (await fs.readFile(seenLog, "utf8"))
        .trim()
        .split("\n")
        .map(
          (line) => JSON.parse(line) as { by: string; session: { sessionId: string; projectId: string }; cwd: string },
        )

      expect(
        seen.some(
          (e) =>
            e.by === "effect" && e.session.sessionId === entry.sessionId && e.session.projectId === entry.projectId,
        ),
        `effect plugin did not receive session context: ${JSON.stringify(seen)}`,
      )
      expect(
        seen.some(
          (e) =>
            e.by === "promise" &&
            e.session.sessionId === entry.sessionId &&
            !("projectId" in e.session) &&
            e.cwd === w.repository,
        ),
        `promise plugin did not receive session context: ${JSON.stringify(seen)}`,
      )

      const all = await list(w)
      const effectStats = all.find((p) => p.pluginId === "tool-effect")
      const promiseStats = all.find((p) => p.pluginId === "tool-promise")
      expect(
        effectStats !== undefined && effectStats.calls === 4 && effectStats.refused === 1,
        `effect stats: ${JSON.stringify(effectStats)}`,
      )
      expect(
        promiseStats !== undefined && promiseStats.calls === 3 && promiseStats.refused === 1,
        `promise stats: ${JSON.stringify(promiseStats)}`,
      )

      await fs.rm(effectFile)
      await fs.rm(promiseFile)
    },
  },
]

export default { source: import.meta.filename, checks: [...checks, ...pluginSessions] }
