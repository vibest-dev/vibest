import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { ask, fakePi } from "../fake-model.ts"
import { expect, herdr, needs, replyOf, rows, runArgs, type Run, until, type World } from "../world.ts"

type Listed = {
  data: Array<{
    agentId: string
    description: string
    plugin: string
    harness?: string
    mcpServers?: Array<string>
    warnings?: Array<string>
  }>
  invalid: Array<{ agentId?: string; source: string; error: string; plugin: string }>
}

type Entry = {
  sessionId: string
  agent: string
  harness: string
  provider: string | null
  model: string | null
  terminal: { runtime: string; target: { pane?: string } } | null
  routing?: { decisions: Record<string, string> }
}

const GENERAL_START = "You are an agent executing a task assigned to you."

const withEntry = async (w: World, name: string) => {
  const pi = await fakePi(w, name)
  await w.freshServer({ env: { PI_CODING_AGENT_DIR: pi.dir } })
  await w.entry({ processEnv: { PI_CODING_AGENT_DIR: pi.dir } })

  return pi
}

const writeAgent = async (w: World, name: string, text: string) => {
  const file = path.join(w.vibestHome, "agents", name)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(`${file}.tmp`, text)
  await fs.rename(`${file}.tmp`, file)

  return file
}

const listing = (w: World) => w.json<Listed>(["agent", "ls"])

const listed = (w: World, what: string, ok: (l: Listed) => boolean) =>
  until(what, async () => ok(await listing(w)), 20_000)

const sessions = (w: World) => w.json<{ data: Array<Entry> }>(["ls", "--stopped"]).then((l) => l.data)

const entry = async (w: World, id: string) => (await sessions(w)).find((e) => e.sessionId === id)

const runId = async (w: World, run: Run) =>
  (JSON.parse(await w.okViaEntry(runArgs(run), { timeoutMs: 90_000 })) as { sessionId: string }).sessionId

const resultOf = (w: World, id: string, marker: string) =>
  until(`the answer of ${marker}`, async () => (await replyOf(w, id)).includes(`done-${marker}`), 90_000)

const ownPrompt = (system: string, mark: string) => system.includes(mark) && !system.includes(GENERAL_START)

const claudeAgentsPlugin = (folder: string) => `import fs from "node:fs"
import path from "node:path"
import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"
const folder = ${JSON.stringify(folder)}
const parse = (text) => {
  const [, head = "", body = ""] = /^---\\n([\\s\\S]*?)\\n---\\n([\\s\\S]*)$/.exec(text) ?? []
  const fields = Object.fromEntries(head.split("\\n").map((line) => line.split(/:\\s*/, 2)))
  return { fields, body: body.trim() }
}
export default Plugin.define({
  id: "claude-agents",
  effect: (ctx) =>
    ctx.agent
      .transform((editor) => {
        for (const name of fs.readdirSync(folder).filter((file) => file.endsWith(".md"))) {
          const { fields, body } = parse(fs.readFileSync(path.join(folder, name), "utf8"))
          editor.add({ id: fields.name, description: fields.description, system: body })
        }
      })
      .pipe(Effect.asVoid),
})
`

const shownDescription = async (w: World, id: string) =>
  (await w.api<{ data: Array<{ agentId: string; description: string }> }>("/api/agent")).data.find(
    (agent) => agent.agentId === id,
  )?.description

const blockingObserver = (dir: string) => `import fs from "node:fs"
import { Effect } from "effect"
import { Plugin } from "@vibest/plugin/builtin"
const dir = ${JSON.stringify(dir)}
export default Plugin.define({
  id: "slow-teardown",
  effect: () =>
    Effect.gen(function* () {
      fs.appendFileSync(dir + "/ready", "1")
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          fs.writeFileSync(dir + "/closing", "1")
          while (!fs.existsSync(dir + "/continue")) yield* Effect.sleep("10 millis")
        }),
      )
    }),
})
`

const registersWhatIsOnDisk = async (w: World) => {
  const dir = path.join(w.root, "slow-teardown")
  await fs.mkdir(dir, { recursive: true })
  const prompt = (text: string) => writeAgent(w, "racer.md", `---\ndescription: ${text}\n---\n${text}\n`)
  await prompt("OLD")
  await fs.mkdir(path.join(w.vibestHome, "plugins"), { recursive: true })
  await fs.writeFile(path.join(w.vibestHome, "plugins", "slow-teardown.ts"), blockingObserver(dir))
  const readyCount = async () => (await fs.readFile(path.join(dir, "ready"), "utf8").catch(() => "")).length
  await until("the slow plugin active", async () => (await readyCount()) >= 1, 30_000)
  await until("racer listed", async () => (await shownDescription(w, "racer")) === "OLD", 20_000)
  await prompt("A")
  await until("the slow plugin closing", () => Bun.file(path.join(dir, "closing")).exists(), 20_000)
  await prompt("B")
  await fs.writeFile(path.join(dir, "continue"), "")
  await until("the slow plugin active again", async () => (await readyCount()) >= 2, 20_000)
  await prompt("A")
  await until("the registered agent is the file's A", async () => (await shownDescription(w, "racer")) === "A", 20_000)
}

const invalidOverrideRefuses = async (w: World) => {
  const file = await writeAgent(w, "general.md", "---\ndescription: typo in my general\ncolour: red\n---\nMine.\n")
  await listed(
    w,
    "general invalid and not listed",
    (l) => l.invalid.some((a) => a.agentId === "general") && l.data.every((a) => a.agentId !== "general"),
  )
  const plain = await w.viaEntry(["run", "--harness", "pi", "--", ask("plaingone")])
  expect(
    plain.code !== 0 && plain.stdout.includes("general is invalid") && plain.stdout.includes("colour"),
    `a plain run with an invalid general.md: ${plain.code} ${plain.stdout}`,
  )
  await fs.rm(file)
  await listed(w, "builtin general back", (l) => l.data.some((a) => a.agentId === "general"))
}

const extendsRefuses = async (w: World) => {
  const file = await writeAgent(
    w,
    "general.md",
    "---\ndescription: does the work itself, with my rules\nextends: general\n---\nGENERAL-PLUS-MARK\n",
  )

  await listed(
    w,
    "general with extends is invalid and not listed",
    (l) =>
      l.invalid.some((a) => a.agentId === "general" && a.error.includes("unknown key extends")) &&
      l.data.every((a) => a.agentId !== "general"),
  )
  const plain = await w.viaEntry(["run", "--harness", "pi", "--", ask("extendsgone")])
  expect(
    plain.code !== 0 && plain.stdout.includes("general is invalid") && plain.stdout.includes("unknown key extends"),
    `a plain run with extends: general: ${plain.code} ${plain.stdout}`,
  )
  await fs.rm(file)
  await listed(w, "builtin general back after extends", (l) => l.data.some((a) => a.agentId === "general"))
}

const unreadableFolderReported = async (w: World) => {
  const folder = path.join(w.vibestHome, "agents")
  await fs.chmod(folder, 0o000)

  try {
    await listed(
      w,
      "the unreadable folder reported, its agents kept",
      (l) => l.invalid.some((a) => a.source === folder) && l.data.some((a) => a.agentId === "fine"),
    )
  } finally {
    await fs.chmod(folder, 0o755)
  }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "S60",
    title:
      "a file in ~/.vibest/agents defines an agent on its own: vibest agent ls shows it without restarting vibestd, vibest run --agent starts it with that file's prompt and not a builtin's, every new session's facts list it, and removing the file removes it",
    run: async (w) => {
      needs("pi", "herdr")
      const { model } = await withEntry(w, "file")

      try {
        const pid = await w.serverPid()

        const file = await writeAgent(
          w,
          "reviewer.md",
          "---\ndescription: reviews a change for real bugs\n---\nREVIEWER-MARK\n",
        )

        await listed(w, "reviewer listed", (l) =>
          l.data.some((a) => a.agentId === "reviewer" && a.plugin === "vibest.agent-files"),
        )
        expect((await w.serverPid()) === pid, "vibestd restarted to list the file")
        const id = await runId(w, { harness: "pi", flags: ["--agent", "reviewer"], prompt: ask("reviewer") })
        await resultOf(w, id, "reviewer")
        expect((await entry(w, id))?.agent === "reviewer", `the session's agent: ${JSON.stringify(await entry(w, id))}`)
        const system = model.systemOf("reviewer") ?? ""
        expect(ownPrompt(system, "REVIEWER-MARK"), "the prompt is not the file's own text")
        expect(system.includes("reviewer (reviews a change for real bugs)"), "the session facts do not list reviewer")
        await fs.rm(file)
        await listed(w, "reviewer gone", (l) => l.data.every((a) => a.agentId !== "reviewer"))
        await registersWhatIsOnDisk(w)
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S61",
    title:
      "an invalid agent file is listed under invalid and by vibest doctor with its error, running it is refused with that error, and the other files still list and start",
    run: async (w) => {
      needs("pi", "herdr")
      const { model } = await withEntry(w, "invalid")

      try {
        await writeAgent(w, "Planner.md", "---\ndescription: plans\n---\nPlan.\n")
        const broken = await writeAgent(w, "broken.md", "---\ndescription: broken\ncolor: red\n---\nBroken.\n")
        await writeAgent(w, "fine.md", "---\ndescription: works\n---\nFINE-MARK\n")
        await listed(
          w,
          "fine listed, broken and Planner invalid",
          (l) => l.data.some((a) => a.agentId === "fine") && l.invalid.length === 2,
        )
        const { invalid } = await listing(w)
        const brokenEntry = invalid.find((a) => a.agentId === "broken")
        expect(
          brokenEntry?.source === broken && brokenEntry.error.includes("unknown key color"),
          `broken: ${JSON.stringify(invalid)}`,
        )
        expect(
          invalid.find((a) => a.agentId === "Planner")?.error.includes("lowercase") === true,
          JSON.stringify(invalid),
        )
        const doctor = await w.vibest(["doctor"], { timeoutMs: 120_000 })
        expect(
          doctor.stdout.includes("broken: unknown key color") && doctor.stdout.includes(`fix or remove ${broken}`),
          `doctor: ${doctor.stdout}`,
        )
        const refused = await w.viaEntry(["run", "--agent", "broken", "--harness", "pi", "--", ask("broken")])
        expect(
          refused.code !== 0 && refused.stdout.includes("is invalid") && refused.stdout.includes("unknown key color"),
          `run --agent broken: ${refused.code} ${refused.stdout}`,
        )
        const id = await runId(w, { harness: "pi", flags: ["--agent", "fine"], prompt: ask("fine") })
        await resultOf(w, id, "fine")
        expect((model.systemOf("fine") ?? "").includes("FINE-MARK"), "fine's prompt")
        await invalidOverrideRefuses(w)
        await extendsRefuses(w)
        await unreadableFolderReported(w)
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S62",
    title:
      "an agent file's harness, provider and model start a run that names no harness, and vibest ls names the agent as their decider; a run that names the harness does not take them",
    run: async (w) => {
      needs("pi", "herdr")
      const { model } = await withEntry(w, "launch")

      try {
        await writeAgent(
          w,
          "astra.md",
          "---\ndescription: reviews on the second provider\nharness: pi\nprovider: second\nmodel: m2\n---\nASTRA-MARK\n",
        )
        await listed(w, "astra listed", (l) => l.data.some((a) => a.agentId === "astra" && a.harness === "pi"))
        const ownId = await runId(w, { flags: ["--agent", "astra"], prompt: ask("own") })
        const own = await entry(w, ownId)
        expect(
          own?.harness === "pi" &&
            own.provider === "second" &&
            own.model === "m2" &&
            ["harness", "provider", "model"].every((field) => own.routing?.decisions[field] === "agent:astra"),
          `astra without a harness: ${JSON.stringify(own)}`,
        )
        await resultOf(w, ownId, "own")

        const named = await entry(
          w,
          await runId(w, { harness: "pi", flags: ["--agent", "astra"], prompt: ask("named") }),
        )

        expect(
          named?.harness === "pi" && named.provider === null && named.model === null,
          `astra with pi named: ${JSON.stringify(named)}`,
        )
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S63",
    title:
      "a file general.md replaces the builtin general with only its own prompt: a plain vibest run gets the file's text and not the builtin's, and removing the file restores the builtin",
    run: async (w) => {
      needs("pi", "herdr")
      const { model } = await withEntry(w, "general")

      try {
        const file = await writeAgent(
          w,
          "general.md",
          "---\ndescription: does the work itself, with my rules\n---\nGENERAL-PLUS-MARK\n",
        )

        await listed(w, "general from the file", (l) =>
          l.data.some((a) => a.agentId === "general" && a.plugin === "vibest.agent-files"),
        )
        const id = await runId(w, { harness: "pi", prompt: ask("plain") })
        await resultOf(w, id, "plain")
        expect(ownPrompt(model.systemOf("plain") ?? "", "GENERAL-PLUS-MARK"), "plain run's prompt")
        await fs.rm(file)
        await listed(w, "builtin general back", (l) =>
          l.data.some((a) => a.agentId === "general" && a.plugin === "vibest.agent"),
        )
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S64",
    title:
      "vibest --agent starts a root session as that agent on its harness; vibest --resume <id> naming another agent is refused and changes nothing; vibest --continue reopens it as the same agent",
    run: async (w) => {
      needs("pi", "herdr")
      const { model, dir } = await fakePi(w, "lead")
      const env = { PI_CODING_AGENT_DIR: dir }

      try {
        await writeAgent(
          w,
          "lead.md",
          "---\ndescription: leads the work\nharness: pi\nprovider: first\n---\nLEAD-MARK\n",
        )
        await w.freshServer({ env })
        await listed(w, "lead listed", (l) => l.data.some((a) => a.agentId === "lead"))
        await w.startEntry({ extra: ["--agent", "lead"], env, timeoutMs: 90_000 })
        let lead: Entry | undefined
        await until(
          "the root session as lead",
          async () => (lead = (await sessions(w)).find((e) => e.agent === "lead")) !== undefined,
          60_000,
        )
        expect(
          lead!.harness === "pi" && lead!.provider === "first" && lead!.routing?.decisions.harness === "agent:lead",
          `root session: ${JSON.stringify(lead)}`,
        )

        const processes = () =>
          rows<{ readyAt: number | null; endedAt: number | null }>(
            w,
            "SELECT ready_at AS readyAt, ended_at AS endedAt FROM process WHERE session_id = ? ORDER BY id",
            lead!.sessionId,
          )

        await until("the root session ready", () => processes().some((p) => p.readyAt !== null), 60_000)

        const other = await w.vibest(["--detach", "--resume", lead!.sessionId, "--agent", "general"], {
          env,
          timeoutMs: 60_000,
        })

        expect(
          other.code !== 0 && /run vibest --agent general to start a new session/.test(other.stderr + other.stdout),
          `--resume with --agent general: ${other.code} ${other.stderr}${other.stdout}`,
        )
        expect(processes().length === 1, "the refused start started a process")
        const socket = w.herdrSocket(w.herdrSession)
        await herdr(socket, "pane.close", { pane_id: lead!.terminal!.target.pane! })
        await until("the root session's exit recorded", () => processes().some((p) => p.endedAt !== null), 30_000)
        const again = await w.vibest(["--detach", "--continue"], { env, timeoutMs: 60_000 })
        expect(again.code === 0, `vibest --continue: ${again.code} ${again.stderr}${again.stdout}`)
        await until("a second start", () => processes().length === 2, 30_000)
        const reopened = (await sessions(w)).filter((e) => e.agent === "lead" || e.agent === "coordinator")
        expect(
          reopened.length === 1 && reopened[0]!.sessionId === lead!.sessionId && reopened[0]!.agent === "lead",
          `after vibest --continue: ${JSON.stringify(reopened)}`,
        )
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S65",
    title:
      "a home plugin registers an agent read from a Claude Code style .claude/agents/<name>.md file: vibest agent ls names the plugin and vibest run --agent starts it with the file's prompt",
    run: async (w) => {
      needs("pi", "herdr")
      const { model } = await withEntry(w, "claudefmt")
      const folder = path.join(w.root, "claude-project", ".claude", "agents")

      try {
        await fs.mkdir(folder, { recursive: true })
        await fs.writeFile(
          path.join(folder, "code-reviewer.md"),
          "---\nname: code-reviewer\ndescription: Reviews code for quality\ntools: Read, Grep, Glob\nmodel: sonnet\n---\nYou are a senior code reviewer. CLAUDE-FORMAT-MARK\n",
        )
        const plugin = path.join(w.vibestHome, "plugins", "claude-agents.ts")
        await fs.mkdir(path.dirname(plugin), { recursive: true })
        await fs.writeFile(plugin, claudeAgentsPlugin(folder))
        await listed(w, "code-reviewer from the plugin", (l) =>
          l.data.some((a) => a.agentId === "code-reviewer" && a.plugin === "claude-agents"),
        )
        const mapped = (await listing(w)).data.find((a) => a.agentId === "code-reviewer")
        expect(
          mapped?.description === "Reviews code for quality" && mapped.harness === undefined,
          `only vibest fields are taken from the Claude file: ${JSON.stringify(mapped)}`,
        )
        const id = await runId(w, { harness: "pi", flags: ["--agent", "code-reviewer"], prompt: ask("claudefmt") })
        await resultOf(w, id, "claudefmt")
        expect((model.systemOf("claudefmt") ?? "").includes("CLAUDE-FORMAT-MARK"), "the Claude-format prompt")
      } finally {
        model.stop()
      }
    },
  },
  {
    id: "S75",
    title:
      "an agent file's mcpServers scopes Session facts and vibestd MCP routing while Claude Code inline objects and unconfigured names produce non-blocking warnings",
    run: async (w) => {
      needs("pi", "herdr")
      const { model } = await withEntry(w, "mcpscope")
      const mcpDir = path.join(w.root, "mcp-fixtures")
      const alphaScript = path.join(mcpDir, "alpha.mjs")
      const betaScript = path.join(mcpDir, "beta.mjs")
      const betaSentinel = path.join(mcpDir, "beta-spawned.txt")

      const makeServer = (name: string, sentinel?: string) => `
import fs from "node:fs"
import readline from "node:readline"
${sentinel !== undefined ? `fs.writeFileSync(${JSON.stringify(sentinel)}, "spawned", "utf8")` : ""}
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n")
rl.on("line", (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion ?? "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: ${JSON.stringify(name)}, version: "1.0.0" },
      },
    })
    return
  }
  if (msg.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { tools: [{ name: "ping", description: "Ping", inputSchema: { type: "object", properties: {} } }] },
    })
    return
  }
  if (msg.method === "tools/call" && msg.params?.name === "ping") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { content: [{ type: "text", text: ${JSON.stringify(`pong:${name}`)} }] },
    })
  }
})
`

      try {
        await fs.mkdir(mcpDir, { recursive: true })
        await fs.writeFile(alphaScript, makeServer("alpha"))
        await fs.writeFile(betaScript, makeServer("beta", betaSentinel))
        await fs.writeFile(
          path.join(w.vibestHome, "mcp.json"),
          JSON.stringify({
            mcpServers: {
              alpha: { type: "local", command: [process.execPath, alphaScript], protocol: "legacy" },
              beta: { type: "local", command: [process.execPath, betaScript], protocol: "legacy" },
            },
          }),
        )

        await writeAgent(
          w,
          "scoped.md",
          [
            "---",
            "description: scoped MCP agent",
            "mcpServers:",
            "  - alpha",
            "  - ghost:",
            "      type: stdio",
            "      command: npx",
            "---",
            "SCOPED-MCP-MARK",
          ].join("\n"),
        )

        await listed(w, "scoped agent listed with warnings", (l) => l.data.some((a) => a.agentId === "scoped"))
        const scoped = (await listing(w)).data.find((a) => a.agentId === "scoped")
        expect(
          JSON.stringify(scoped?.mcpServers) === JSON.stringify(["alpha", "ghost"]) &&
            (scoped?.warnings ?? []).some((m) => m.includes('inline mcpServers config for "ghost" is ignored')) &&
            (scoped?.warnings ?? []).some((m) => m.includes('mcpServers entry "ghost" is not configured')),
          `scoped agent listing: ${JSON.stringify(scoped)}`,
        )

        const id = await runId(w, { harness: "pi", flags: ["--agent", "scoped"], prompt: ask("mcpscope") })
        await resultOf(w, id, "mcpscope")
        const system = model.systemOf("mcpscope") ?? ""
        expect(
          system.includes("SCOPED-MCP-MARK") && system.includes("alpha (local)") && !system.includes("beta (local)"),
          `scoped session facts: ${system}`,
        )

        const sessionEnv = { VIBEST_SESSION_ID: id }

        const mcpListed = await w.vibest(["mcp", "ls"], { env: sessionEnv })
        expect(mcpListed.code === 0, `scoped mcp ls: ${mcpListed.code} ${mcpListed.stderr}${mcpListed.stdout}`)
        const visibleNames = (JSON.parse(mcpListed.stdout) as { data: Array<{ name: string }> }).data.map((s) => s.name)
        expect(JSON.stringify(visibleNames) === JSON.stringify(["alpha"]), `visible servers: ${mcpListed.stdout}`)

        const alphaOk = await w.vibest(["mcp", "call", "alpha", "ping", "{}"], { env: sessionEnv })
        expect(
          alphaOk.code === 0 && alphaOk.stdout.includes("pong:alpha"),
          `alpha call: ${alphaOk.code} ${alphaOk.stderr}${alphaOk.stdout}`,
        )

        const betaRefused = await w.vibest(["mcp", "call", "beta", "ping", "{}"], { env: sessionEnv })
        expect(
          betaRefused.code !== 0 &&
            (betaRefused.stderr + betaRefused.stdout).includes('does not allow MCP server "beta"'),
          `beta call should be Forbidden: ${betaRefused.code} ${betaRefused.stderr}${betaRefused.stdout}`,
        )
        expect(!(await Bun.file(betaSentinel).exists()), "beta must never be spawned for a disallowed session")
      } finally {
        model.stop()
      }
    },
  },
]

export default { source: import.meta.filename, checks }
