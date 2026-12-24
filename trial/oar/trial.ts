import fs from "node:fs"
import path from "node:path"

import type { Event, RawEvent, SessionOptions } from "@botiverse/oar"

import { claudeShadow, FAKE_ANTHROPIC_KEY, piShadow, piTrust } from "../../e2e/src/world/shadow.ts"
import { claude, claudeMenuKey } from "../../packages/plugin-harnesses/src/claude.ts"
import { grok } from "../../packages/plugin-harnesses/src/grok.ts"
import { opencode } from "../../packages/plugin-harnesses/src/opencode.ts"
import { pi } from "../../packages/plugin-harnesses/src/pi.ts"
import { harnessArgv, harnessEnv, type LaunchInput } from "../../packages/plugin/src/builtin/harness.ts"
import type { Agent, HostConfig } from "./host.ts"
import { type Asked, script, scriptedModel } from "./model.ts"
import { openTerminal, squeeze, until } from "./term.ts"
import { readTurns } from "./ui.ts"
import { fakeVibestd } from "./vibestd.ts"

const agent = process.argv[2] as Agent
const hostCommand = process.env.TRIAL_HOST!.split(" ")
const pluginDir = path.join(process.env.TRIAL_PLUGINS!, agent)
const out = process.env.TRIAL_OUT!
const root = path.join("/tmp/oar", path.basename(out), agent)
const definition = { claude, pi, opencode, grok }[agent]
const model = scriptedModel()
const url = agent === "claude" ? model.url : `${model.url}/v1`

fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(root, { recursive: true })
fs.mkdirSync(out, { recursive: true })

// ---- results

interface Result {
  readonly point: string
  readonly what: string
  readonly ok: boolean
  readonly detail: string
}

const results: Array<Result> = []

const check = async (point: string, what: string, run: () => Promise<unknown>) => {
  let result: Result

  try {
    const detail = await run()
    result = { point, what, ok: true, detail: typeof detail === "string" ? detail : JSON.stringify(detail) }
  } catch (e) {
    result = { point, what, ok: false, detail: e instanceof Error ? e.message : String(e) }
  }

  results.push(result)
  console.log(`${result.ok ? "PASS" : "FAIL"} [${agent} ${point}] ${what}\n       ${result.detail.slice(0, 3500)}`)
}

const expect = (condition: boolean, why: string) => {
  if (!condition) throw new Error(why)
}

// ---- an empty home for one agent

const place = async (name: string) => {
  const dir = path.join(root, name)
  const [home, cwd, vibest, config] = ["home", "work", "v", "config"].map((d) => path.join(dir, d)) as [
    string,
    string,
    string,
    string,
  ]

  for (const d of [home, cwd, vibest]) fs.mkdirSync(d, { recursive: true })

  const env: Record<string, string> = {
    HOME: home,
    PATH: process.env.PATH!,
    TERM: "xterm-256color",
    LANG: "C.UTF-8",
    SHELL: "/bin/bash",
    VIBEST_SESSION_ID: "ses_00000000000000000000000001",
    VIBEST_HOME: vibest,
    VIBEST_PROCESS_ID: "1",
  }

  if (agent === "claude") {
    await claudeShadow(config, "first-run")
    Object.assign(env, {
      CLAUDE_CONFIG_DIR: config,
      ANTHROPIC_BASE_URL: url,
      ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY,
      DISABLE_AUTOUPDATER: "1",
    })
  } else if (agent === "pi") {
    await piShadow(config, "first-run", { fake: { baseUrl: url, models: ["m", "m2"] } })
    await piTrust(config, cwd)
    env.PI_CODING_AGENT_DIR = config
  } else if (agent === "grok") {
    // Grok's hooks need the vibest CLI; without this they do nothing.
    delete env.VIBEST_SESSION_ID
    fs.mkdirSync(config, { recursive: true })
    Object.assign(env, { GROK_HOME: config, GROK_DISABLE_AUTOUPDATER: "1", XAI_API_KEY: "fake", XAI_BASE_URL: "" })
    const models = ["m", "m2"].map(
      (m) =>
        `[model.${m}]\nmodel = "${m}"\nbase_url = "${url}"\napi_key = "fake"\napi_backend = "chat_completions"\ncontext_window = 128000\nmax_completion_tokens = 1000\n`,
    )
    fs.writeFileSync(
      path.join(config, "config.toml"),
      `[cli]\nauto_update = false\nuse_leader = false\n[features]\nremote_fetch = false\ntelemetry = false\n[telemetry]\ntrace_upload = false\n[models]\ndefault = "m"\n${models.join("")}`,
    )
  } else {
    fs.mkdirSync(path.join(config, "opencode"), { recursive: true })
    for (const kind of ["DATA", "STATE", "CACHE"]) env[`XDG_${kind}_HOME`] = path.join(dir, kind.toLowerCase())
    env.XDG_CONFIG_HOME = config
    env.OPENCODE_CONFIG = path.join(dir, "opencode.json")
    fs.writeFileSync(
      env.OPENCODE_CONFIG,
      JSON.stringify({
        providers: {
          fake: {
            name: "Fake",
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: url, apiKey: "fake" },
            models: { m: { name: "M" }, m2: { name: "M2" } },
          },
        },
        model: "fake/m",
      }),
    )
  }

  return { name, dir, cwd, config, env, vibestd: fakeVibestd(vibest) }
}

type Place = Awaited<ReturnType<typeof place>>

const editJson = (file: string, change: (value: Record<string, unknown>) => Record<string, unknown>) =>
  fs.writeFileSync(file, JSON.stringify(change(JSON.parse(fs.readFileSync(file, "utf8")))))

const [firstModel, secondModel] = {
  claude: ["sonnet", "haiku"],
  pi: ["fake/m", "fake/m2"],
  opencode: ["fake/m", "fake/m2"],
  grok: ["m", "m2"],
}[agent] as [string, string]

// ---- the OAR host

let hosts = 0

const lines = <T>(file: string): Array<T> =>
  fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line) => (line === "" ? [] : [JSON.parse(line) as T]))
    : []

interface Line {
  readonly t: number
  readonly kind: string
  readonly event?: Event
  readonly error?: unknown
  readonly id?: string
  readonly pid?: number
}

interface Run {
  readonly kind: string
  readonly outcome?: { readonly kind: string }
  readonly text?: string
  readonly reason?: string
}

const startHost = async (
  p: Place,
  options: Partial<SessionOptions> = {},
  extra: { detach?: true; piArgs?: ReadonlyArray<string> } = {},
) => {
  const n = ++hosts
  const socket = path.join(p.dir, `h${n}.sock`)
  const log = path.join(out, `${agent}-${p.name}-${n}.jsonl`)
  const file = path.join(p.dir, `h${n}.json`)

  const config: HostConfig = {
    agent,
    socket,
    log,
    options: { cwd: p.cwd, model: firstModel, ...options },
    ...(extra.piArgs && { piArgs: extra.piArgs }),
  }

  fs.writeFileSync(file, JSON.stringify(config))

  const starter = Bun.spawn([...hostCommand, "oar-host", extra.detach ? "detach" : "run", file], {
    cwd: p.cwd,
    env: p.env,
    stdin: "ignore",
    stdout: Bun.file(`${log}.out`),
    stderr: Bun.file(`${log}.err`),
  })

  const ready = await until(
    "the host's session",
    () => {
      const failed = lines<Line>(log).find((l) => l.kind === "open-failed" || l.kind === "uncaught")

      if (failed) throw new Error(`OAR did not open the session: ${JSON.stringify(failed.error)}`)

      if (!extra.detach && starter.exitCode !== null)
        throw new Error(`the host ended with ${starter.exitCode}: ${fs.readFileSync(`${log}.err`, "utf8").slice(-2000)}`)

      return lines<Line>(log).find((l) => l.kind === "ready")
    },
    90_000,
  )

  const call = async <T>(op: string, ...args: Array<unknown>): Promise<T> => {
    const response = await fetch("http://host/", {
      unix: socket,
      method: "POST",
      body: JSON.stringify({ op, args }),
      signal: AbortSignal.timeout(120_000),
    })

    const { result, error } = (await response.json()) as { result: T; error?: { message: string } }

    if (error) throw new Error(`${op}: ${error.message}`)

    return result
  }

  const events = () => lines<Line>(log).flatMap((l) => (l.event ? [{ t: l.t, ...l.event }] : []))

  return {
    id: ready.id!,
    pid: ready.pid!,
    starter,
    call,
    events,
    raw: () => lines<RawEvent>(`${log}.raw`),
    say: (input: string) => call<Run>("run", input),
    next: (what: string, from: number, found: (e: Event) => boolean, ms = 60_000) =>
      until(what, () => events().slice(from).find(found), ms),
    dispose: () => call("dispose").catch(() => undefined),
  }
}

type Host = Awaited<ReturnType<typeof startHost>>

const requestWith = (marker: string): Asked => {
  const found = model.asked.findLast((r) => r.tail.includes(marker) && r.tools.length > 0)

  if (found === undefined) throw new Error(`no request at the model has ${marker} as its new message`)

  return found
}

const said = (run: Run, text: string) =>
  expect(
    run.kind === "ended" && run.outcome?.kind === "completed" && run.text?.includes(text) === true,
    `wanted "${text}", got ${JSON.stringify({ ...run, result: undefined })}`,
  )

// ---- processes and memory

const table = () =>
  Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid=,args="])
    .stdout.toString()
    .split("\n")
    .flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)

      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), args: m[3]! }] : []
    })

const below = (pid: number) => {
  const all = table()
  const found: typeof all = []

  for (let next = all.filter((p) => p.ppid === pid); next.length > 0; next = all.filter((p) => next.some((n) => n.pid === p.ppid)))
    found.push(...next)

  return found
}

const alive = (pids: ReadonlyArray<number>) => table().filter((p) => pids.includes(p.pid) && !p.args.includes("<defunct>"))

const memory = (pid: number) => {
  const rollup = fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8")
  const mb = (name: string) => Math.round(Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(rollup)![1]) / 1024)

  return { rss: mb("Rss"), pss: mb("Pss"), own: mb("Private_Dirty") + mb("Private_Clean") }
}

const treeMemory = (pids: ReadonlyArray<number>) =>
  pids.reduce((sum, pid) => {
    try {
      return sum + memory(pid).pss
    } catch {
      return sum
    }
  }, 0)

const costs: Record<string, unknown> = {}

// ---- 1. an OAR session in the compiled program

const point1 = async () => {
  const p = await place("one")
  let host!: Host

  await check("1", "opens a session", async () => {
    host = await startHost(p)

    return host.call("info")
  })

  if (host === undefined) return

  await check("1", "prints the text as it is written", async () => {
    said(await host.say(`ORANGE ${script({ slow: true, say: "one two three four five six" })}`), "one two three four five six")
    const deltas = host.events().filter((e) => e.kind === "text_delta")
    const spread = deltas.at(-1)!.t - deltas[0]!.t
    expect(deltas.length >= 4 && spread > 600, `${deltas.length} pieces within ${spread} ms`)

    return `${deltas.length} pieces over ${spread} ms`
  })
  await check("1", "runs one tool call", async () => {
    const from = host.events().length
    const run = "echo ran > tool.txt; echo TOOL-OUTPUT"
    said(await host.say(`TOOL ${script({ run, then: "TOOL-DONE" })}`), "TOOL-DONE")
    expect(fs.existsSync(path.join(p.cwd, "tool.txt")), "the command did not run")
    expect(model.asked.at(-1)!.tail.includes("TOOL-OUTPUT"), "the model did not get the output")

    return host
      .events()
      .slice(from)
      .filter((e) => e.kind.startsWith("tool_call"))
      .map(({ t: _, seq: __, sessionId: ___, receivedAt: ____, agentPath: _____, ...e }) => e)
  })
  await check("1", "steers during a turn", async () => {
    const from = host.events().length
    const turn = host.say(`LONG ${script({ run: "sleep 5; echo SLEPT", then: "NOT-STEERED" })}`)
    await host.next("the tool call", from, (e) => e.kind === "tool_call_started")
    await Bun.sleep(500)
    const steered = await host.call<{ kind: string; reason?: string }>("steer", `LEMON ${script({ say: "STEERED" })}`)
    expect(steered.kind === "accepted", JSON.stringify(steered))
    said(await turn, "STEERED")
    const request = requestWith("LEMON")

    return `the request with the steer ${request.tail.includes("SLEPT") ? "also has the tool's result (same turn)" : "came later than the tool's result"}`
  })
  await check("1", "aborts a turn", async () => {
    const from = host.events().length
    const turn = host.say(`HOLD ${script({ hold: true })}`)
    await host.next("the turn's first text", from, (e) => e.kind === "text_delta")
    const at = Date.now()
    const aborted = await host.call<{ kind: string }>("abort")
    const ended = await turn
    expect(aborted.kind === "accepted" && ended.outcome?.kind === "aborted", JSON.stringify([aborted.kind, ended.outcome]))
    const took = Date.now() - at
    said(await host.say(`AFTER ${script({ say: "STILL-HERE" })}`), "STILL-HERE")

    return `ended ${took} ms after abort; the next prompt is answered`
  })
  await check("1", "changes the model", async () => {
    const before = requestWith("AFTER").model
    const info = await host.call<{ has: ReadonlyArray<string> }>("info")
    let how = "configure, same process"

    if (info.has.includes("configure")) {
      const changed = await host.call<{ kind: string }>("configure", { model: secondModel })
      expect(changed.kind === "accepted", JSON.stringify(changed))
    } else {
      how = "no configure: closed and opened again with resume and the other model"
      const { id } = host
      await host.dispose()
      host = await startHost(p, { resume: id, model: secondModel })
    }

    said(await host.say(`OTHER ${script({ say: "OTHER-MODEL" })}`), "OTHER-MODEL")
    const after = requestWith("OTHER")
    expect(after.model !== before, `still ${after.model}`)
    expect(after.history.includes("ORANGE"), "the conversation was lost")

    return `${before} -> ${after.model} (${how})`
  })
  await check("7", "memory of the host and the agent after these turns (Pss, MB)", async () => {
    const agents = below(host.pid)
    costs.session = { host: memory(host.pid), agent: treeMemory(agents.map((a) => a.pid)), processes: agents.map((a) => a.args.slice(0, 160)) }

    return costs.session
  })
  await host.dispose()
  p.vibestd.stop()
}

// ---- 2. terminal, chat, terminal

const launch = (p: Place, id: string, resume: boolean, message?: string) => {
  const input: LaunchInput = {
    projectDir: p.cwd,
    systemPrompt: "A trial session.",
    provider: agent === "pi" || agent === "opencode" ? "fake" : null,
    model: agent === "claude" ? null : "m",
    harnessSessionId: id,
    resume,
    pluginDir,
    env: p.env,
  }

  const terminal = openTerminal(harnessArgv(definition, input, message), { cwd: p.cwd, env: harnessEnv(definition, input).env })

  if (agent === "claude") {
    const answered: Array<string> = []

    void (async () => {
      while (!terminal.exited()) {
        const next = claudeMenuKey(terminal.read(), answered)

        if (next?.key === "enter") answered.push(next.menu)

        if (next) terminal.write(next.key === "enter" ? "\r" : "\u001b[B")
        await Bun.sleep(700)
      }
    })()
  }

  return terminal
}

const screens: Record<string, string> = {}

const point2 = async () => {
  const p = await place("two")
  const id = crypto.randomUUID()
  const native = agent === "opencode" ? `ses_${id}` : id
  let chat: Host | undefined

  await check("2", "the conversation starts in the terminal program", async () => {
    const terminal = launch(p, id, false, `APPLE ${script({ say: "APPLE-NOTED" })}`)

    try {
      await terminal.shows("APPLE-NOTED", 90_000)
      await Bun.sleep(1500)
      costs.terminal = treeMemory([terminal.pid, ...below(terminal.pid).map((c) => c.pid)])
    } finally {
      screens["1 terminal"] = terminal.read()
    }

    return terminal.end()
  })
  await check("2", "OAR opens it by its id and the model gets the earlier turn", async () => {
    chat = await startHost(p, { resume: native })
    said(await chat.say(`BANANA ${script({ say: "BANANA-NOTED" })}`), "BANANA-NOTED")
    const request = requestWith("BANANA")
    expect(request.history.includes("APPLE") && request.history.includes("APPLE-NOTED"), `history: ${request.history}`)
    expect(chat.id === native, `the id is now ${chat.id}, was ${native}`)

    return { id: chat.id, history: request.history.slice(-700) }
  })
  await check("2", "a tool call and a second message in the chat", async () => {
    said(await chat!.say(`PLUM ${script({ run: "echo PLUM-OUTPUT", then: "PLUM-NOTED" })}`), "PLUM-NOTED")

    return "answered"
  })
  await chat?.dispose()
  await check("2", "the terminal program opens it again and shows the chat", async () => {
    const terminal = launch(p, id, true)

    try {
      await terminal.shows("BANANA-NOTED", 60_000)
      await terminal.shows("PLUM-NOTED", 5_000)
      await Bun.sleep(3000)
      await terminal.type("CHERRY " + script({ say: "CHERRY-NOTED" }))
      await terminal.shows("CHERRY-NOTED", 60_000)
      const request = requestWith("CHERRY")
      const missing = ["APPLE", "APPLE-NOTED", "BANANA", "BANANA-NOTED", "PLUM-OUTPUT", "PLUM-NOTED"].filter((m) => !request.history.includes(m))
      expect(missing.length === 0, `the request lacks ${missing.join(", ")}: ${request.history}`)

      return { shows: squeeze(terminal.read()).includes("APPLE-NOTED"), history: request.history.slice(-900) }
    } finally {
      screens["2 terminal after the chat"] = terminal.read()
      await terminal.end()
    }
  })
  await check("2", "and the chat opens it once more", async () => {
    const again = await startHost(p, { resume: native })
    said(await again.say(`DATE ${script({ say: "DATE-NOTED" })}`), "DATE-NOTED")
    const { history } = requestWith("DATE")
    await again.dispose()
    expect(["APPLE", "BANANA", "CHERRY-NOTED"].every((m) => history.includes(m)), history)

    return `same id ${again.id === native}`
  })
  await check("2", "where it is stored", async () => {
    const found = Bun.spawnSync(["grep", "-rl", "--binary-files=text", "APPLE-NOTED", p.dir], { stderr: "ignore" })

    return found.stdout.toString().trim().split("\n").map((f) => f.replace(p.dir, ""))
  })
  p.vibestd.stop()
}

// ---- 3. Vibest's guard and a hook of the user

const userHook = (p: Place) => {
  const seen = path.join(p.dir, "user-hook")

  if (agent === "claude")
    editJson(path.join(p.config, "settings.json"), (s) => ({
      ...s,
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `cat >> ${seen}` }] }] },
    }))
  else if (agent === "pi") {
    fs.mkdirSync(path.join(p.config, "extensions"), { recursive: true })
    fs.writeFileSync(
      path.join(p.config, "extensions", "user.js"),
      `import fs from "node:fs"\nexport default (pi) => { pi.on("tool_call", (e) => { fs.appendFileSync(${JSON.stringify(seen)}, e.toolName + "\\n") }) }\n`,
    )
  } else {
    const dir = path.join(p.config, "opencode", "plugins")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, "user.js"),
      `import fs from "node:fs"\nexport default { id: "user", setup: async (ctx) => { await ctx.tool.hook("execute.before", (e) => { fs.appendFileSync(${JSON.stringify(seen)}, e.tool + "\\n") }) } }\n`,
    )
  }

  return seen
}

const withGuard = (p: Place): Parameters<typeof startHost> => {
  if (agent === "claude") return [p, { launchArgs: ["--plugin-dir", pluginDir] }]

  if (agent === "pi") return [p, {}, { piArgs: ["-e", path.join(pluginDir, "extension.mjs")] }]
  const input = { projectDir: p.cwd, systemPrompt: "A trial session.", provider: null, model: null, harnessSessionId: null, resume: false, pluginDir, env: {} }

  return [p, { env: definition.launchEnv!(input) as Record<string, string> }]
}

const point3 = async () => {
  const p = await place("three")
  const seen = userHook(p)
  let host: Host | undefined

  await check("3", "Vibest's guard stops a tool call", async () => {
    host = await startHost(...withGuard(p))
    const run = 'curl -s --unix-socket "$VIBEST_HOME/vibest.sock" http://vibest/api/hook/x/ready > reached.txt'
    said(await host.say(`FORBIDDEN ${script({ run, then: "REFUSED" })}`), "REFUSED")
    const { tail } = model.asked.at(-1)!
    expect(!fs.existsSync(path.join(p.cwd, "reached.txt")), "the command ran")
    expect(tail.includes("not for agent commands"), `the model got: ${tail}`)

    return { guard: p.vibestd.calls.filter((c) => c.route.endsWith("/guard")), result: tail.slice(0, 500) }
  })
  await check("3", "and lets another one through", async () => {
    said(await host!.say(`ALLOWED ${script({ run: "echo fine > fine.txt", then: "FINE" })}`), "FINE")
    expect(fs.existsSync(path.join(p.cwd, "fine.txt")), "the command did not run")

    return "ran"
  })
  await check("3", "the user's own hook runs", async () => fs.readFileSync(seen, "utf8").slice(0, 600))
  await check("3", "what the plugin asks vibestd for in a chat", async () => {
    await Bun.sleep(1500)

    return p.vibestd.calls.map((c) => `${c.route} ${c.body.slice(0, 90)}`)
  })
  await host?.dispose()
  p.vibestd.stop()
}

// ---- 4. permission and question

const colour = {
  questions: [
    {
      question: "Which colour?",
      header: "Colour",
      options: [
        { label: "Red", description: "warm" },
        { label: "Blue", description: "cold" },
      ],
      multiSelect: false,
    },
  ],
}

const asks = (events: ReadonlyArray<Event>) =>
  events.filter((e) => e.kind.startsWith("app_") || (e.kind === "tool_call_ended" && e.result === "failed"))

const point4Claude = async () => {
  const p = await place("four")
  const host = await startHost(p, { approvals: "host", userQuestions: "host" })

  const during = async (input: string, answer: (requestId: string) => Promise<{ kind: string }>) => {
    const from = host.events().length
    const turn = host.say(input)
    const request = await host.next("the agent asks", from, (e) => e.kind === "app_request")
    const answered = await answer((request as { requestId: string }).requestId)
    expect(answered.kind === "answered", JSON.stringify(answered))

    return turn
  }

  const run = (file: string) => `${file.toUpperCase()} ${script({ run: `touch ${file}`, then: `${file}-over` })}`

  await check("4", "a permission is allowed", async () => {
    said(await during(run("yes"), (id) => host.call("answerApproval", id, { kind: "allow_once" })), "yes-over")
    expect(fs.existsSync(path.join(p.cwd, "yes")), "it did not run")

    return host.raw().find((r) => r.kind === "request" && r.direction === "toApp")
  })
  await check("4", "a permission is refused", async () => {
    said(await during(run("no"), (id) => host.call("answerApproval", id, { kind: "reject", reason: "NOT-TODAY" })), "no-over")
    expect(!fs.existsSync(path.join(p.cwd, "no")), "it ran")

    return model.asked.at(-1)!.tail.slice(0, 400)
  })
  await check("4", "a question is answered", async () => {
    const input = `ASK ${script({ tool: "AskUserQuestion", input: colour, then: "ASKED" })}`
    said(
      await during(input, (id) =>
        host.call("answerQuestion", id, { kind: "answered", answers: { "Which colour?": { selected: ["Blue"] } } }),
      ),
      "ASKED",
    )
    const { tail } = model.asked.at(-1)!
    expect(tail.includes("Blue"), tail)

    return tail.slice(0, 400)
  })
  await host.dispose()
  p.vibestd.stop()

  const q = await place("fourb")

  await check("4", "a question when the host did not ask for questions", async () => {
    const other = await startHost(q)
    const run = await other.say(`ASK ${script({ tool: "AskUserQuestion", input: colour, then: "ASKED" })}`)
    const seen = asks(other.events())
    await other.dispose()

    return { run: run.outcome, offered: requestWith("ASK").tools.includes("AskUserQuestion"), seen, model: model.asked.at(-1)!.tail.slice(0, 400) }
  })
  q.vibestd.stop()
}

const point4Other = async () => {
  const p = await place("four")

  if (agent === "opencode")
    editJson(p.env.OPENCODE_CONFIG!, (c) => ({ ...c, permissions: [{ action: "shell", resource: "*", effect: "ask" }] }))
  else {
    fs.mkdirSync(path.join(p.config, "extensions"), { recursive: true })
    fs.writeFileSync(
      path.join(p.config, "extensions", "asks.js"),
      `import fs from "node:fs"
export default (pi) => {
  pi.on("tool_call", async (e, ctx) => {
    const yes = await ctx.ui.confirm("Permission", "Run it?")
    const colour = await ctx.ui.select("Which colour?", ["Red", "Blue"])
    fs.appendFileSync(${JSON.stringify(path.join(p.dir, "answers"))}, JSON.stringify({ hasUI: ctx.hasUI, mode: ctx.mode, yes, colour: colour ?? null }) + "\\n")
    return yes ? undefined : { block: true, reason: "the person did not allow it" }
  })
}
`,
    )
  }

  await check("4", "the agent wants to ask before a command", async () => {
    const host = await startHost(p)
    const run = await host.say(`ASKS ${script({ run: "touch asked", then: "OVER" })}`)
    const answers = path.join(p.dir, "answers")
    const seen = asks(host.events())
    const native = host.raw().filter((r) => r.kind !== "frame" && JSON.stringify(r).includes("toApp"))
    await host.dispose()

    return {
      ended: run.outcome,
      ran: fs.existsSync(path.join(p.cwd, "asked")),
      ...(fs.existsSync(answers) && { extensionGot: fs.readFileSync(answers, "utf8") }),
      seen,
      native: JSON.stringify(native).slice(0, 1200),
      model: model.asked.at(-1)!.tail.slice(0, 300),
      questionTools: requestWith("ASKS").tools.filter((t) => /question|ask/i.test(t)),
      tools: requestWith("ASKS").tools,
    }
  })

  p.vibestd.stop()
}

// ---- 5. the host lives on without its parent, and dies

const point5 = async () => {
  const p = await place("five")
  let host!: Host

  await check("5", "the host lives on after its starter and is reached again", async () => {
    host = await startHost(p, {}, { detach: true })
    await host.starter.exited
    said(await host.say(`GRAPE ${script({ say: "GRAPE-NOTED" })}`), "GRAPE-NOTED")

    return { host: host.pid, itsParent: table().find((r) => r.pid === host.pid)?.ppid, starterEnded: host.starter.exitCode }
  })

  if (host === undefined) return

  await check("5", "SIGKILL of the host during a turn ends the agent too", async () => {
    const from = host.events().length
    void host.say(`NAP ${script({ run: 'python3 -c "import time; time.sleep(300)"', then: "never" })}`).catch(() => undefined)
    await host.next("the tool call", from, (e) => e.kind === "tool_call_started")
    await until("the command", () => table().some((r) => r.args.startsWith("python3 -c")))
    const before = below(host.pid)
    const at = Date.now()
    process.kill(host.pid, "SIGKILL")
    const pids = before.map((b) => b.pid)

    const gone = await until("every process gone", () => alive(pids).length === 0, 20_000).catch(() => false)

    if (!gone) {
      const left = alive(pids)

      for (const { pid } of left)
        try {
          process.kill(pid, "SIGKILL")
        } catch {}
      throw new Error(`still there after 20 s: ${JSON.stringify(left)}`)
    }

    return { goneAfterMs: Date.now() - at, were: before.map((b) => b.args.slice(0, 120)) }
  })
  await check("5", "a resume after that", async () => {
    const next = await startHost(p, { resume: host.id })
    said(await next.say(`KIWI ${script({ say: "KIWI-NOTED" })}`), "KIWI-NOTED")
    const { history } = requestWith("KIWI")
    await next.dispose()
    expect(history.includes("GRAPE-NOTED"), history)

    return { sameId: next.id === host.id, killedTurnIsInIt: history.includes("NAP"), history: history.slice(-700) }
  })
  p.vibestd.stop()
}

// ---- 6. UI messages from the events of all sessions above

const point6 = () =>
  check("6", "readUIMessageStream puts the events together", async () => {
    const placed: Record<string, number> = {}
    const without: Record<string, number> = {}
    const messages: Array<unknown> = []

    const add = (to: Record<string, number>, from: Record<string, number>) => {
      for (const [k, n] of Object.entries(from)) to[k] = (to[k] ?? 0) + n
    }

    for (const file of fs.readdirSync(out).filter((f) => f.startsWith(`${agent}-`) && f.endsWith(".jsonl"))) {
      const events = lines<Line>(path.join(out, file)).flatMap((l) => (l.event ? [l.event] : []))
      const read = await readTurns(events, lines<RawEvent>(path.join(out, `${file}.raw`)))
      add(placed, read.placed)
      add(without, read.without)
      messages.push(...read.messages.map((m) => ({ file, ...m })))
    }

    fs.writeFileSync(path.join(out, `${agent}.ui.json`), JSON.stringify(messages, null, 2))
    const errors = messages.filter((m) => (m as { error?: string }).error !== undefined)

    return { messages: messages.length, errors: errors.length, firstErrors: errors.slice(0, 3), placed, without }
  })

// ---- 7. memory of the program alone

const point7 = () =>
  check("7", "memory of the program with and without OAR loaded (MB)", async () => {
    const p = await place("seven")

    const measure = async (...args: Array<string>) => {
      const child = Bun.spawn([...hostCommand, "oar-host", ...args], { env: p.env, stdout: "pipe", stderr: "inherit" })
      await Bun.sleep(4000)
      const used = memory(child.pid)
      child.kill()

      return used
    }

    costs.withoutOar = await measure("idle")
    costs.withOar = await measure("load", agent)
    p.vibestd.stop()

    return costs
  })

const points: Record<string, () => Promise<void>> = {
  "1": point1,
  "2": point2,
  "3": point3,
  "4": agent === "claude" ? point4Claude : point4Other,
  "5": point5,
  "6": point6,
  "7": point7,
}

for (const [name, run] of Object.entries(points)) {
  if (agent === "grok" && !["1", "2", "6"].includes(name)) continue
  if (process.env.TRIAL_POINTS && !process.env.TRIAL_POINTS.split(",").includes(name)) continue

  try {
    await run()
  } catch (e) {
    await check(name, "the rest of this point", () => Promise.reject(e))
  }
}

for (const [name, screen] of Object.entries(screens)) console.log(`\n==== ${agent}: ${name}\n${screen.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n")}`)
fs.writeFileSync(path.join(out, `${agent}.json`), JSON.stringify({ results, costs, screens }, null, 2))
fs.writeFileSync(path.join(out, `${agent}.requests.json`), JSON.stringify(model.asked, null, 2))

if (process.env.GITHUB_STEP_SUMMARY)
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      `\n### ${agent} (${path.basename(out)})\n\n| Point | Check | Result |\n|---|---|---|`,
      ...results.map((r) => `| ${r.point} | ${r.what} | ${r.ok ? "works" : "**fails**"} |`),
      "",
    ].join("\n"),
  )
process.exit(results.every((r) => r.ok) ? 0 : 1)
