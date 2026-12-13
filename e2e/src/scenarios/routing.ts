import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { ask, claudeEnv, fakeAnthropic, fakePi } from "../fake-model.ts"
import { type HarnessInfo, usable } from "../harness-info.ts"
import { expect, herdr, needs, replyOf, rows, runArgs, type Run, until, type World } from "../world.ts"
import { configurePlugins } from "../world/plugins.ts"
import { dropHerdrSession, project } from "./inbox.ts"

type Entry = {
  sessionId: string
  agent: string
  harness: string
  provider: string | null
  model: string | null
  projectId: string
  createdAt: number
  terminal: { runtime: string; target: { pane?: string } } | null
  routing?: { decisions: Record<string, string> }
}

const writePlugin = async (w: World, id: string, effect: string) => {
  const file = path.join(w.vibestHome, "plugins", `${id}.ts`)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(
    `${file}.tmp`,
    `import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
export default Plugin.define({ id: ${JSON.stringify(id)}, effect: (ctx) => ${effect} })
`,
  )
  await fs.rename(`${file}.tmp`, file)
  await until(`plugin ${id} active`, async () => (await w.activePlugins()).includes(id), 30_000)

  return file
}

const withoutDefaultHarness = async (w: World) => {
  await configurePlugins(w, (plugins) => [...plugins, "-vibest.harness-default"])
  await until(
    "vibest.harness-default removed",
    async () => !(await w.activePlugins()).includes("vibest.harness-default"),
    30_000,
  )
}

const withDefaultHarness = async (w: World) => {
  await configurePlugins(w, (plugins) => plugins.filter((p) => p !== "-vibest.harness-default"))
  await until(
    "vibest.harness-default back",
    async () => (await w.activePlugins()).includes("vibest.harness-default"),
    30_000,
  )
}

const sessions = (w: World, cwd = w.repository) =>
  w.json<{ data: Array<Entry> }>(["ls", "--stopped"], { cwd }).then((l) => l.data)

const entry = async (w: World, id: string) => (await sessions(w)).find((e) => e.sessionId === id)

const runId = async (w: World, run: Run) => {
  const printed = JSON.parse(await w.okViaEntry(runArgs(run), { timeoutMs: 90_000 })) as {
    environmentId: string
    sessionId: string
  }

  expect(
    Object.keys(printed).sort().join() === "environmentId,sessionId" && printed.environmentId === w.environmentId,
    `vibest run prints only the local session reference: ${JSON.stringify(printed)}`,
  )

  return printed.sessionId
}

const resultOf = (w: World, id: string, marker: string) =>
  until(`the answer of ${marker}`, async () => (await replyOf(w, id)).includes(`done-${marker}`), 90_000)

const entrySession = async (w: World) => {
  let entry: Entry | undefined
  await until(
    "the root session in vibest ls",
    async () => {
      entry = (await sessions(w)).find((e) => e.agent === "coordinator")

      return entry !== undefined
    },
    60_000,
  )

  return entry!
}

const factLines = (file: string): Promise<Array<string>> =>
  fs.readFile(file, "utf8").then(
    (text) => text.split("\n").filter(Boolean),
    () => [],
  )

const observer = (file: string, types: string) => `import { Plugin } from "@vibest/plugin/builtin"
import { Effect, Stream } from "effect"
import fs from "node:fs"
export default Plugin.define({
  id: "observer",
  effect: (ctx) =>
    ctx.event.subscribe(${types}).pipe(
      Stream.runForEach((fact) => Effect.sync(() => fs.appendFileSync(${JSON.stringify(file)}, \`\${fact.type} \${"sessionId" in fact.data ? fact.data.sessionId : "-"}\\n\`))),
      Effect.forkScoped,
      Effect.asVoid,
    ),
})
`

const promised = (facts: string, cleanup: string) => `import fs from "node:fs"
import { Plugin } from "@vibest/plugin"
export default Plugin.define({
  id: "promised",
  setup: async (ctx) => {
    await ctx.session.hook("start.before", async (e) => {
      if (e.harness === undefined && e.prompt.includes("done-promised")) e.provider = "second"
    })
    void (async () => {
      for await (const fact of ctx.event.subscribe({ types: ["session.execution.succeeded"] }))
        fs.appendFileSync(${JSON.stringify(facts)}, \`\${fact.type} \${fact.data.sessionId}\\n\`)
    })()
    return () => fs.appendFileSync(${JSON.stringify(cleanup)}, "cleanup\\n")
  },
})
`

const checks: ReadonlyArray<Check> = [
  {
    id: "G5",
    title:
      "a routing plugin's session.start.before changes the start: the run starts Pi, ls names the plugin as the decider of the field it changed, and its answer arrives",
    run: async (w) => {
      needs("pi", "herdr")
      const { model, dir } = await fakePi(w, "route")

      try {
        await w.freshServer({ env: { PI_CODING_AGENT_DIR: dir } })
        await w.entry({ processEnv: { PI_CODING_AGENT_DIR: dir } })
        await writePlugin(
          w,
          "router",
          `ctx.session.hook("start.before", (e) => Effect.sync(() => { if (e.prompt.includes("done-routed")) e.provider = "second" }))`,
        )
        const id = await runId(w, { prompt: ask("routed") })
        const e = await entry(w, id)
        expect(
          e?.harness === "pi" && e.routing?.decisions.provider === "router",
          `routed session: ${JSON.stringify(e)}`,
        )
        await resultOf(w, id, "routed")
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "G6",
    title:
      "a built-in plugin's harness.transform points Pi at another binary: `vibest harness ls` shows it, the next `vibest run --harness pi` starts it, and removing the plugin restores the builtin `pi`",
    run: async (w) => {
      needs("pi", "herdr")
      const { model, dir } = await fakePi(w, "wrap")
      const bin = path.join(w.root, "bin")
      const marker = path.join(w.root, "wrapper-ran")

      try {
        await fs.mkdir(bin)
        await fs.writeFile(path.join(bin, "pi-wrapped"), `#!/bin/sh\necho ran >> '${marker}'\nexec pi "$@"\n`, {
          mode: 0o755,
        })
        const serverEnv = { PI_CODING_AGENT_DIR: dir, PATH: `${bin}:${w.env().PATH}` }
        await w.freshServer({ env: serverEnv })
        await w.entry({ processEnv: serverEnv })

        const piBinary = async () =>
          (await w.json<{ data: Array<HarnessInfo> }>(["harness", "ls"], { timeoutMs: 60_000 })).data.find(
            (h) => h.harnessId === "pi",
          )

        const file = await writePlugin(
          w,
          "wrap-pi",
          `ctx.harness.transform((editor) => editor.update("pi", (d) => { d.binary = "pi-wrapped" }))`,
        )

        await until("harness ls shows pi-wrapped", async () => (await piBinary())?.binary === "pi-wrapped", 30_000)
        expect(usable(await piBinary()), `pi-wrapped not startable: ${JSON.stringify(await piBinary())}`)
        const id = await runId(w, { harness: "pi", prompt: ask("wrapped") })
        await resultOf(w, id, "wrapped")
        expect(await Bun.file(marker).exists(), "the run did not start pi-wrapped")
        await fs.rm(file)
        await until("harness ls shows pi again", async () => (await piBinary())?.binary === "pi", 30_000)
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "H5",
    title:
      "`vibest run` without a harness takes the harness, provider and model of the root session that runs it; a named harness drops provider and model",
    run: async (w) => {
      needs("pi", "herdr")
      const { model, dir } = await fakePi(w, "inherit")

      try {
        await w.freshServer({ env: { PI_CODING_AGENT_DIR: dir } })
        await w.startEntry({
          harness: "pi",
          extra: ["--provider", "second", "--model", "m2"],
          env: { PI_CODING_AGENT_DIR: dir },
          timeoutMs: 90_000,
        })
        const entryRow = await entrySession(w)
        expect(
          entryRow.harness === "pi" && entryRow.provider === "second" && entryRow.model === "m2",
          `root session: ${JSON.stringify(entryRow)}`,
        )
        const inherited = await entry(w, await runId(w, { prompt: ask("frommain") }))
        expect(
          inherited?.harness === "pi" && inherited.provider === "second" && inherited.model === "m2",
          `frommain: ${JSON.stringify(inherited)}`,
        )
        const named = await entry(w, await runId(w, { harness: "pi", prompt: ask("named") }))
        expect(
          named?.harness === "pi" && named.provider === null && named.model === null,
          `named harness: ${JSON.stringify(named)}`,
        )
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "H6",
    title:
      "`vibest` without `--harness`: a project's first start with the default deliberately removed (`-vibest.harness-default`) fails asking for it; with the default back, a Pi root session that exits is reopened with `vibest --continue` on Pi (the default does not override reuse)",
    run: async (w) => {
      needs("pi", "herdr")
      const { model, dir } = await fakePi(w, "reuse")

      try {
        await w.freshServer({ env: { PI_CODING_AGENT_DIR: dir } })
        await withoutDefaultHarness(w)
        const first = await w.vibest(["--detach"], { timeoutMs: 60_000 })
        expect(
          first.code !== 0 && /no harness was chosen: pass --harness/.test(first.stderr + first.stdout),
          `first start without --harness: ${first.code} ${first.stderr}${first.stdout}`,
        )
        await withDefaultHarness(w)
        await w.startEntry({ harness: "pi", env: { PI_CODING_AGENT_DIR: dir }, timeoutMs: 90_000 })
        const entryRow = await entrySession(w)

        const processes = () =>
          rows<{ harness: string; readyAt: number | null; endedAt: number | null }>(
            w,
            "SELECT harness, ready_at AS readyAt, ended_at AS endedAt FROM process WHERE session_id = ? ORDER BY id",
            entryRow.sessionId,
          )

        await until("the root session ready", () => processes().some((p) => p.readyAt !== null), 60_000)
        const socket = w.herdrSocket(w.herdrSession)
        await herdr(socket, "pane.close", { pane_id: entryRow.terminal!.target.pane! })
        await until("the root session's exit recorded", () => processes().some((p) => p.endedAt !== null), 30_000)

        const again = await w.vibest(["--detach", "--continue"], {
          env: { PI_CODING_AGENT_DIR: dir },
          timeoutMs: 60_000,
        })

        expect(again.code === 0, `restart without --harness: ${again.code} ${again.stderr}${again.stdout}`)
        await until("a second start", () => processes().length === 2, 30_000)
        const started = processes()[1]!
        expect(started.harness === "pi", `restarted with ${JSON.stringify(started)}`)
        await until("the restarted Pi ready", () => processes()[1]?.readyAt != null, 60_000)
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "H7",
    title:
      "the default harness is Claude: a project's first bare `vibest` without --harness starts its root session on Claude; a user plugin that picks Pi wins over the default; when Claude cannot start it fails `no harness was chosen`",
    run: async (w) => {
      needs("claude", "pi", "herdr")
      const anthropic = fakeAnthropic(() => "ok")
      const { model, dir } = await fakePi(w, "dflt")
      const session = `${w.herdrSession}-dflt`

      const startedIn = async (name: string, env: Record<string, string>) => {
        const repo = await project(w, name)
        await w.startEntry({ session, cwd: repo, env, timeoutMs: 120_000 })
        let main: Entry | undefined
        await until(
          `the root session of ${name}`,
          async () => (main = (await sessions(w, repo)).find((e) => e.agent === "coordinator")) !== undefined,
          60_000,
        )

        return main!
      }

      try {
        await w.freshServer()
        const claude = await startedIn("dflt-claude", await claudeEnv(w, "dflt", anthropic.url, w.config.claude))
        expect(claude.harness === "claude", `first start without --harness: ${JSON.stringify(claude)}`)

        const router = await writePlugin(
          w,
          "router",
          `ctx.session.hook("start.before", (e) => Effect.sync(() => { e.harness = "pi" }))`,
        )

        const pi = await startedIn("dflt-pi", { PI_CODING_AGENT_DIR: dir })
        expect(pi.harness === "pi", `a plugin picking Pi: ${JSON.stringify(pi)}`)
        await fs.rm(router)
        await until("router gone", async () => !(await w.activePlugins()).includes("router"))

        await writePlugin(
          w,
          "no-claude",
          `ctx.harness.transform((editor) => editor.update("claude", (d) => { d.binary = "claude-not-installed" }))`,
        )
        await until(
          "claude not startable",
          async () =>
            (await w.json<{ data: Array<HarnessInfo> }>(["harness", "ls"], { timeoutMs: 60_000 })).data.some(
              (h) => h.harnessId === "claude" && !usable(h),
            ),
          30_000,
        )
        const repo = await project(w, "dflt-none")
        const refused = await w.vibest(["--detach"], { cwd: repo, timeoutMs: 60_000 })
        expect(
          refused.code !== 0 && /no harness was chosen/.test(refused.stderr + refused.stdout),
          `claude unavailable: ${refused.code} ${refused.stderr}${refused.stdout}`,
        )
      } finally {
        model.stop()
        anthropic.stop()
        await dropHerdrSession(w, session)
      }
    },
  },
  {
    id: "G14",
    title:
      "`-<id>` in vibest.json removes a builtin plugin by exact id and `-*` does not; deleting the line brings the builtin back without restarting vibestd",
    run: async (w) => {
      needs("herdr")
      const users = [1, 2].map((n) => path.join(w.vibestHome, "users", `user-${n}`))

      for (const [n, folder] of users.entries()) {
        await fs.mkdir(folder, { recursive: true })
        await fs.writeFile(
          path.join(folder, "index.ts"),
          `import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
export default Plugin.define({ id: "user-${n + 1}", effect: () => Effect.void })
`,
        )
      }

      await configurePlugins(w, () => ["-*", "-vibest.harness-default", ...users])
      await w.freshServer()
      const pid = await w.serverPid()

      const active = () => w.activePlugins()

      await until(
        "the user plugins active",
        async () => (await active()).filter((id) => id.startsWith("user-")).length === 2,
        60_000,
      )
      const ids = await active()
      expect(
        !ids.includes("vibest.harness-default") && ids.includes("vibest.runtime-choice"),
        `after -* and -vibest.harness-default: ${ids}`,
      )
      await configurePlugins(w, () => ["-*", ...users])
      await until(
        "vibest.harness-default back",
        async () => (await active()).includes("vibest.harness-default"),
        60_000,
      )
      expect((await w.serverPid()) === pid, "vibestd restarted")
    },
  },
  {
    id: "G12",
    covers: ["G2"],
    title:
      "a plugin's ctx.event.subscribe sees the public facts of a real Pi subagent in order (session.inbox.enqueued, session.created, session.execution.started, session.execution.succeeded) and no process.* or live events; a new revision of the plugin gets the next agent's facts and the old one stops",
    run: async (w) => {
      needs("pi", "herdr")
      const { model, dir } = await fakePi(w, "observe")
      const first = path.join(w.root, "facts-first")
      const second = path.join(w.root, "facts-second")
      const file = path.join(w.vibestHome, "plugins", "observer.ts")

      const save = async (text: string) => {
        await fs.mkdir(path.dirname(file), { recursive: true })
        await fs.writeFile(`${file}.tmp`, text)
        await fs.rename(`${file}.tmp`, file)
      }

      const ordered = [
        "session.inbox.enqueued",
        "session.created",
        "session.execution.started",
        "session.execution.succeeded",
      ]

      const of = (lines: ReadonlyArray<string>, id: string) =>
        lines.flatMap((line) => (line.endsWith(` ${id}`) ? [line.split(" ")[0]!] : []))

      const inOrder = (types: ReadonlyArray<string>) => {
        let at = 0

        for (const type of types) if (type === ordered[at]) at++

        return at === ordered.length
      }

      try {
        await w.freshServer({ env: { PI_CODING_AGENT_DIR: dir } })
        await w.entry({ processEnv: { PI_CODING_AGENT_DIR: dir } })
        await save(observer(first, JSON.stringify({ types: ordered })))
        await until("the observer active", async () => (await w.activePlugins()).includes("observer"))
        const one = await runId(w, { harness: "pi", prompt: ask("observed") })
        await resultOf(w, one, "observed")
        await until("the first agent's facts in order", async () => inOrder(of(await factLines(first), one)), 60_000)
        const seen = of(await factLines(first), one)
        expect(
          seen.every((type) => ordered.includes(type)),
          `the observer got facts it did not ask for: ${JSON.stringify(seen)}`,
        )

        const revision = (
          await w.api<{ data: Array<{ pluginId: string; revision: string }> }>("/api/plugin")
        ).data.find((p) => p.pluginId === "observer")!.revision

        await save(observer(second, "{}"))
        await until("the new revision active", async () =>
          (
            await w.api<{ data: Array<{ pluginId: string; status: string; revision: string }> }>("/api/plugin")
          ).data.some((p) => p.pluginId === "observer" && p.status === "active" && p.revision !== revision),
        )
        const before = (await factLines(first)).length
        const two = await runId(w, { harness: "pi", prompt: ask("observedagain") })
        await resultOf(w, two, "observedagain")
        await until("the second agent's facts in order", async () => inOrder(of(await factLines(second), two)), 60_000)
        const all = await factLines(second)
        expect(
          !all.some((line) =>
            /^(process\.|session\.inbox\.delivery\.started|environment\.connected|remote\.|terminal\.|runtime\.reset|session\.changed|project\.changed|drain\.)/.test(
              line,
            ),
          ),
          `internal process facts or signals reached the plugin: ${JSON.stringify(all)}`,
        )
        expect(
          (await factLines(first)).length === before,
          `the replaced revision still wrote: ${JSON.stringify((await factLines(first)).slice(before))}`,
        )
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "G13",
    title:
      "a plugin written as { id, setup } with Promises routes `vibest run -- <task>` to a real Pi, ls names it as the decider, its event.subscribe iterator gets the agent's session.execution.succeeded, and deleting the file runs its cleanup",
    run: async (w) => {
      needs("pi", "herdr")
      const { model, dir } = await fakePi(w, "promised")
      const facts = path.join(w.root, "promised-facts")
      const cleanup = path.join(w.root, "promised-cleanup")
      const file = path.join(w.vibestHome, "plugins", "promised.ts")

      try {
        await w.freshServer({ env: { PI_CODING_AGENT_DIR: dir } })
        await w.entry({ processEnv: { PI_CODING_AGENT_DIR: dir } })
        await fs.mkdir(path.dirname(file), { recursive: true })
        await fs.writeFile(`${file}.tmp`, promised(facts, cleanup))
        await fs.rename(`${file}.tmp`, file)
        await until("the setup plugin active", async () => (await w.activePlugins()).includes("promised"))
        const id = await runId(w, { prompt: ask("promised") })
        const e = await entry(w, id)
        expect(
          e?.harness === "pi" && e.routing?.decisions.provider === "promised",
          `routed session: ${JSON.stringify(e)}`,
        )
        await resultOf(w, id, "promised")
        await until(
          "the agent's session.execution.succeeded",
          async () => (await factLines(facts)).includes(`session.execution.succeeded ${id}`),
          60_000,
        )
        expect((await factLines(cleanup)).length === 0, "cleanup ran while the plugin was loaded")
        await fs.rm(file)
        await until("the plugin unloaded", async () => !(await w.activePlugins()).includes("promised"))
        await until("its cleanup ran", async () => (await factLines(cleanup)).join() === "cleanup", 30_000)
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "H23",
    title:
      "a harness whose model listing hangs holds up nothing else: right after vibestd starts `vibest harness ls` answers while grok's listing is pending, `vibest run --harness pi` is admitted before that listing ends, and `vibest harness models grok` then names the failure",
    run: async (w) => {
      needs("pi", "herdr")
      const { model, dir } = await fakePi(w, "hang")
      const bin = path.join(w.root, "hanging-bin")

      try {
        await fs.mkdir(bin)
        await fs.writeFile(
          path.join(bin, "grok"),
          '#!/bin/sh\n[ "$1" = models ] && exec sleep 600\necho grok 1.0.0\n',
          {
            mode: 0o755,
          },
        )
        const serverEnv = { PI_CODING_AGENT_DIR: dir, PATH: `${bin}:${w.env().PATH}` }
        await w.freshServer({ env: serverEnv })

        const listing = async () =>
          (await w.json<{ data: Array<HarnessInfo> }>(["harness", "ls"])).data.find((h) => h.harnessId === "grok")

        const grok = await listing()
        expect(usable(grok) && grok?.listing.type === "pending", `harness ls: ${JSON.stringify(grok)}`)

        await w.entry({ processEnv: serverEnv })
        const id = await runId(w, { harness: "pi", prompt: ask("unheld") })
        await resultOf(w, id, "unheld")

        const refused = await w.vibest(["harness", "models", "grok"], { timeoutMs: 60_000 })
        expect(
          refused.code !== 0 &&
            refused.stdout.trim() === "" &&
            refused.stderr.includes("HarnessListingFailed: ") &&
            refused.stderr.includes("did not list its models within 15 seconds"),
          `harness models grok: ${refused.code} ${refused.stderr}${refused.stdout}`,
        )
        const failed = await listing()
        const admitted = (await sessions(w)).find((s) => s.sessionId === id)?.createdAt
        expect(
          failed?.listing.type === "failed" &&
            failed.listing.reason === "timeout" &&
            admitted !== undefined &&
            admitted < failed.listing.listedAt &&
            failed.listing.retryAt > failed.listing.listedAt &&
            failed.listing.message.includes("did not list its models"),
          `pi admitted at ${admitted}, grok's listing after the failure: ${JSON.stringify(failed)}`,
        )
      } finally {
        model.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
