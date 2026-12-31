import fs from "node:fs/promises"
import path from "node:path"

type ToolSpec = { readonly name: string; readonly input: Record<string, unknown> }
type CaseSpec = {
  readonly name: string
  readonly tool: ToolSpec
  readonly hookDecision?: Record<string, unknown>
  readonly action:
    | "hook-wait"
    | "term-no"
    | "term-esc"
    | "term-words-type"
    | "term-words-tab"
    | "allow-wait"
    | "allow-esc-running"
}

const OUT = path.resolve("walk-out")
const BASE = "/tmp/claude-refusal-capture"
const API_KEY = "sk-ant-fake-0123456789abcdefghijklmnop"

const sse = (events: ReadonlyArray<readonly [string, object]>) =>
  new Response(
    events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } },
  )

const startModel = () => {
  let seq = 0
  let currentTool: ToolSpec | undefined
  let sentTool = false
  let seenToolResult = false
  const requests: Array<{ readonly messages: unknown }> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      if (!new URL(req.url).pathname.endsWith("/messages")) return Response.json({ input_tokens: 1 })
      const body = (await req.json()) as {
        readonly stream?: boolean
        readonly tools?: ReadonlyArray<{ readonly name?: string }>
        readonly messages?: ReadonlyArray<{ readonly role?: string; readonly content?: unknown }>
      }
      const isMain = body.tools?.some(({ name }) => name === "Bash") === true
      if (!body.stream || !isMain) {
        return Response.json({
          id: `msg_aux_${++seq}`,
          type: "message",
          role: "assistant",
          model: "claude-fake",
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 1, output_tokens: 1 },
        })
      }

      requests.push({ messages: body.messages ?? [] })
      const hasResult = (body.messages ?? []).some(
        (m) => Array.isArray(m.content) && m.content.some((b: { type?: string }) => b?.type === "tool_result"),
      )
      if (hasResult) seenToolResult = true

      const call = !sentTool && !hasResult && currentTool !== undefined ? currentTool : undefined
      if (call !== undefined) sentTool = true

      const id = `msg_cap_${++seq}`
      const block =
        call === undefined
          ? { type: "text", text: "" }
          : { type: "tool_use", id: `toolu_cap_${seq}`, name: call.name, input: {} }
      const delta =
        call === undefined
          ? { type: "text_delta", text: "Okay, I will skip the build folder for now." }
          : { type: "input_json_delta", partial_json: JSON.stringify(call.input) }

      return sse([
        [
          "message_start",
          {
            message: {
              id,
              type: "message",
              role: "assistant",
              model: "claude-fake",
              content: [],
              stop_reason: null,
              usage: { input_tokens: 1, output_tokens: 1 },
            },
          },
        ],
        ["content_block_start", { index: 0, content_block: block }],
        ["content_block_delta", { index: 0, delta }],
        ["content_block_stop", { index: 0 }],
        [
          "message_delta",
          { delta: { stop_reason: call === undefined ? "end_turn" : "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } },
        ],
        ["message_stop", {}],
      ])
    },
  })

  return {
    url: `http://127.0.0.1:${server.port}`,
    reset(tool: ToolSpec) {
      currentTool = tool
      sentTool = false
      seenToolResult = false
      requests.length = 0
    },
    sentTool: () => sentTool,
    seenToolResult: () => seenToolResult,
    requests: () => [...requests],
    stop: () => server.stop(true),
  }
}

const runCmd = async (cmd: ReadonlyArray<string>, env: Record<string, string | undefined>) => {
  const cleanEnv: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (v !== undefined) cleanEnv[k] = v
  const proc = Bun.spawn([...cmd], { env: cleanEnv, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, stdout, stderr }
}

const hcKey = (c: string) =>
  c === " " ? "space" : c === "." ? "." : /[A-Z]/.test(c) ? `shift+${c.toLowerCase()}` : c

const waitFor = async (check: () => Promise<boolean> | boolean, ms: number) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return true
    await Bun.sleep(200)
  }
  return false
}

const findJsonls = async (dir: string): Promise<Array<string>> => {
  const out: Array<string> = []
  const walk = async (at: string) => {
    const entries = await fs.readdir(at, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const p = path.join(at, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.name.endsWith(".jsonl")) out.push(p)
    }
  }
  await walk(dir)
  return out
}

const CASES: ReadonlyArray<CaseSpec> = [
  {
    name: "hook-deny-bare",
    tool: { name: "Bash", input: { command: "mkdir build", description: "Make the build folder" } },
    hookDecision: { behavior: "deny", interrupt: true },
    action: "hook-wait",
  },
  {
    name: "hook-deny-words",
    tool: { name: "Bash", input: { command: "mkdir build", description: "Make the build folder" } },
    hookDecision: { behavior: "deny", message: "Skip build folder for now." },
    action: "hook-wait",
  },
  {
    name: "hook-deny-no-interrupt",
    tool: { name: "Bash", input: { command: "mkdir build", description: "Make the build folder" } },
    hookDecision: { behavior: "deny" },
    action: "hook-wait",
  },
  {
    name: "hook-deny-question-bare",
    tool: {
      name: "AskUserQuestion",
      input: {
        questions: [
          {
            question: "Which folder?",
            header: "Folder",
            options: [
              { label: "build", description: "Use build" },
              { label: "dist", description: "Use dist" },
            ],
            multiSelect: false,
          },
        ],
      },
    },
    hookDecision: { behavior: "deny", interrupt: true },
    action: "hook-wait",
  },
  {
    name: "hook-deny-question-words",
    tool: {
      name: "AskUserQuestion",
      input: {
        questions: [
          {
            question: "Which folder?",
            header: "Folder",
            options: [
              { label: "build", description: "Use build" },
              { label: "dist", description: "Use dist" },
            ],
            multiSelect: false,
          },
        ],
      },
    },
    hookDecision: { behavior: "deny", message: "Skip asking for now." },
    action: "hook-wait",
  },
  {
    name: "term-deny-no",
    tool: { name: "Bash", input: { command: "mkdir build", description: "Make the build folder" } },
    action: "term-no",
  },
  {
    name: "term-deny-esc",
    tool: { name: "Bash", input: { command: "mkdir build", description: "Make the build folder" } },
    action: "term-esc",
  },
  {
    name: "term-deny-words-type",
    tool: { name: "Bash", input: { command: "mkdir build", description: "Make the build folder" } },
    action: "term-words-type",
  },
  {
    name: "term-deny-words-tab",
    tool: { name: "Bash", input: { command: "mkdir build", description: "Make the build folder" } },
    action: "term-words-tab",
  },
  {
    name: "ordinary-error",
    tool: { name: "Bash", input: { command: "echo oops; exit 1", description: "Fail with exit 1" } },
    hookDecision: { behavior: "allow" },
    action: "allow-wait",
  },
  {
    name: "interrupted-running",
    tool: { name: "Bash", input: { command: "sleep 30", description: "Wait thirty seconds" } },
    hookDecision: { behavior: "allow" },
    action: "allow-esc-running",
  },
]

const main = async () => {
  await fs.rm(BASE, { recursive: true, force: true })
  const work = path.join(BASE, "work")
  const hcDirs = {
    rt: path.join(BASE, "hc-rt"),
    st: path.join(BASE, "hc-st"),
    cfg: path.join(BASE, "hc-cfg"),
  }
  for (const d of [work, hcDirs.rt, hcDirs.st, hcDirs.cfg, OUT]) await fs.mkdir(d, { recursive: true, mode: 0o700 })
  await fs.writeFile(path.join(hcDirs.cfg, "herdr-core-config.toml"), "notes = false\n")
  await fs.mkdir(path.join(hcDirs.cfg, "herdr-core"), { recursive: true })
  await fs.writeFile(path.join(hcDirs.cfg, "herdr-core/config.toml"), "notes = false\n")

  const model = startModel()
  const hcEnv = {
    ...process.env,
    HC_SESSION: "cap",
    HC_SOCKET: path.join(BASE, "hc.sock"),
    XDG_RUNTIME_DIR: hcDirs.rt,
    XDG_STATE_HOME: hcDirs.st,
    XDG_CONFIG_HOME: hcDirs.cfg,
    ANTHROPIC_BASE_URL: model.url,
    ANTHROPIC_API_KEY: API_KEY,
    ANTHROPIC_AUTH_TOKEN: undefined,
    CLAUDE_CODE_OAUTH_TOKEN: undefined,
  }
  const hc = (...args: ReadonlyArray<string>) => runCmd(["hc", ...args], hcEnv)
  const started = await hc("server", "start")
  if (started.code !== 0) throw new Error(`hc server start failed: ${started.stderr}`)

  try {
    const realWork = await fs.realpath(work)
    for (const c of CASES) {
      console.log(`\n========== CASE: ${c.name} ==========`)
      const caseDir = path.join(OUT, c.name)
      const cfgDir = path.join(BASE, `cfg-${c.name}`)
      await fs.mkdir(caseDir, { recursive: true })
      await fs.mkdir(cfgDir, { recursive: true })
      await fs.rm(path.join(work, "build"), { recursive: true, force: true })

      await fs.writeFile(
        path.join(cfgDir, ".claude.json"),
        JSON.stringify({
          hasCompletedOnboarding: true,
          lastOnboardingVersion: "2.1.358",
          hasSeenAutoModeEntryWarning: true,
          hasResetAutoModeOptInForDefaultOffer: true,
          hasSeenAutoModeOutsideReadPrompt: true,
          customApiKeyResponses: { approved: [API_KEY.slice(-20)], rejected: [] },
          projects: { [realWork]: { hasTrustDialogAccepted: true } },
        }),
      )

      const settings: Record<string, unknown> = {
        disableAutoMode: "disable",
        permissions: { defaultMode: "default", disableAutoMode: "disable", ask: ["Bash"] },
      }
      if (c.hookDecision !== undefined) {
        const hookPath = path.join(cfgDir, "perm-hook.sh")
        const payload = JSON.stringify({
          hookSpecificOutput: { hookEventName: "PermissionRequest", decision: c.hookDecision },
        })
        await fs.writeFile(hookPath, `#!/usr/bin/env bash\ncat > /dev/null\nprintf '%s\\n' '${payload}'\n`, {
          mode: 0o755,
        })
        settings.hooks = {
          PermissionRequest: [{ hooks: [{ type: "command", command: hookPath }] }],
        }
      }
      await fs.writeFile(path.join(cfgDir, "settings.json"), JSON.stringify(settings))

      model.reset(c.tool)
      const term = `cap-${c.name}`
      const launch = await runCmd(
        [
          "hc",
          "run",
          "--bg",
          "--keep",
          "--name",
          term,
          "--cwd",
          realWork,
          "--",
          "env",
          `CLAUDE_CONFIG_DIR=${cfgDir}`,
          `ANTHROPIC_BASE_URL=${model.url}`,
          `ANTHROPIC_API_KEY=${API_KEY}`,
          "claude",
          "--permission-mode",
          "default",
        ],
        hcEnv,
      )
      if (launch.code !== 0) {
        console.log("launch failed:", launch.stderr, launch.stdout)
        continue
      }

      const readScreen = async () => (await hc("read", term)).stdout
      const ready = await waitFor(async () => (await readScreen()).includes("❯"), 25_000)
      if (!ready) {
        const scr = await readScreen()
        await fs.writeFile(path.join(caseDir, "screen-not-ready.txt"), scr)
        console.log("not ready, screen:\n", scr.slice(-1000))
        continue
      }

      await hc("keys", term, "g", "o", "enter")
      await waitFor(() => model.sentTool(), 25_000)

      if (c.action === "hook-wait" || c.action === "allow-wait") {
        await Bun.sleep(4_000)
        await waitFor(
          async () =>
            model.seenToolResult() ||
            (await readScreen()).includes("Interrupted") ||
            (await readScreen()).includes("not run") ||
            (await readScreen()).includes("denied"),
          15_000,
        )
        await Bun.sleep(2_000)
      } else if (c.action === "allow-esc-running") {
        await Bun.sleep(3_000)
        await hc("keys", term, "escape")
        await Bun.sleep(3_000)
      } else {
        const sawPrompt = await waitFor(async () => (await readScreen()).includes("Do you want to proceed?"), 20_000)
        const promptScreen = await readScreen()
        await fs.writeFile(path.join(caseDir, "screen-prompt.txt"), promptScreen)
        console.log("prompt screen:\n", promptScreen.slice(-1200))

        if (sawPrompt) {
          if (c.action === "term-esc") {
            await hc("keys", term, "escape")
          } else {
            const lines = promptScreen.split("\n")
            const noLine = lines.find((l) => /\d+\.\s+No\b/.test(l))
            const noIdx = noLine ? Number(/\b(\d+)\.\s+No\b/.exec(noLine)?.[1] ?? "3") : 3
            for (let i = 1; i < noIdx; i += 1) {
              await hc("keys", term, "down")
              await Bun.sleep(150)
            }
            const onNoScreen = await readScreen()
            await fs.writeFile(path.join(caseDir, "screen-on-no.txt"), onNoScreen)
            if (c.action === "term-no") {
              await hc("keys", term, "enter")
            } else if (c.action === "term-words-type") {
              await hc("keys", term, ...[..."Skip build folder for now."].map(hcKey))
              await Bun.sleep(300)
              await fs.writeFile(path.join(caseDir, "screen-typed.txt"), await readScreen())
              await hc("keys", term, "enter")
            } else if (c.action === "term-words-tab") {
              await hc("keys", term, "tab")
              await Bun.sleep(300)
              await fs.writeFile(path.join(caseDir, "screen-after-tab.txt"), await readScreen())
              await hc("keys", term, ...[..."Skip build folder for now."].map(hcKey))
              await Bun.sleep(300)
              await fs.writeFile(path.join(caseDir, "screen-typed.txt"), await readScreen())
              await hc("keys", term, "enter")
            }
          }
          await Bun.sleep(4_000)
        }
      }

      const finalScreen = await readScreen()
      await fs.writeFile(path.join(caseDir, "screen-final.txt"), finalScreen)
      await fs.writeFile(path.join(caseDir, "requests.json"), JSON.stringify(model.requests(), null, 2))
      await hc("keys", term, "ctrl+c")
      await Bun.sleep(400)
      await hc("keys", term, "ctrl+c")
      await Bun.sleep(400)

      const jsonls = await findJsonls(cfgDir)
      for (const [i, file] of jsonls.entries()) {
        const text = await fs.readFile(file, "utf8")
        await fs.writeFile(path.join(caseDir, `transcript-${i}.jsonl`), text)
        console.log(`--- ${c.name} transcript-${i}.jsonl ---\n${text}`)
      }
    }
  } finally {
    await hc("server", "stop")
    model.stop()
  }
}

await main()
