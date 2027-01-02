import fs from "node:fs/promises"
import path from "node:path"

import type { Permission } from "@vibest/schema/permission"
import type { Session } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import { Predicate, type Schema } from "effect"

import type { Check } from "../check.ts"
import { heldReplies, paced, sseHeaders } from "../fake-model.ts"
import { followingText } from "../live-text.ts"
import { binary, checkout, expect, needs, row, rows, until, type World } from "../world.ts"
import { piShadow } from "../world/shadow.ts"
import { inboxRows } from "./delivery.ts"

type Reply =
  | string
  | { thinking: ReadonlyArray<string>; text: ReadonlyArray<string> }
  | ReadableStream<Uint8Array>
  | { tool: string; input: Schema.JsonObject }
  | { error: string; status?: 400 }

const fakeModel = () => {
  const waiting: Array<(reply: Reply) => void> = []
  const requests: Array<string> = []
  const received: Array<string> = []
  const stages: Array<{ at: number; event: string }> = []
  const classifier = { verdict: "<severity>5</severity>" }
  let sequence = 0

  const answer = (reply: Reply, openAI = false) => {
    if (reply instanceof ReadableStream) return new Response(reply, { headers: sseHeaders })

    if (Predicate.hasProperty(reply, "error"))
      return Response.json(
        {
          type: "error",
          error: { type: reply.status ? "invalid_request_error" : "authentication_error", message: reply.error },
        },
        { status: reply.status ?? 401 },
      )
    const call = Predicate.hasProperty(reply, "tool") ? reply : undefined
    const thinking = Predicate.hasProperty(reply, "thinking") ? reply.thinking : []
    const texts = Predicate.isString(reply) ? [reply] : Predicate.hasProperty(reply, "text") ? reply.text : []

    const streamed = (frames: ReadonlyArray<string>) =>
      new Response(texts.length > 1 ? paced(frames) : frames.join(""), { headers: sseHeaders })

    const blocks: ReadonlyArray<{ block: object; deltas: ReadonlyArray<object> }> =
      call === undefined
        ? [
            {
              block: { type: "thinking", thinking: "", signature: "" },
              deltas: [
                ...thinking.map((thought) => ({ type: "thinking_delta", thinking: thought })),
                { type: "signature_delta", signature: "c2lnbmVk" },
              ],
            },
            { block: { type: "text", text: "" }, deltas: texts.map((text) => ({ type: "text_delta", text })) },
          ].slice(thinking.length === 0 ? 1 : 0)
        : [
            {
              block: { type: "tool_use", id: "toolu_status_" + ++sequence, name: call.tool, input: {} },
              deltas: [{ type: "input_json_delta", partial_json: JSON.stringify(call.input) }],
            },
          ]

    if (openAI) {
      const chunk = (delta: Schema.JsonObject, finish: string | null = null) =>
        "data: " +
        JSON.stringify({
          id: "status",
          object: "chat.completion.chunk",
          created: 1,
          model: "m",
          choices: [{ index: 0, delta, finish_reason: finish }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }) +
        "\n\n"

      const deltas: ReadonlyArray<Schema.JsonObject> =
        call === undefined
          ? [
              ...thinking.map((thought) => ({ role: "assistant", reasoning_content: thought })),
              ...texts.map((content) => ({ role: "assistant", content })),
            ]
          : [
              {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "call_" + sequence,
                    type: "function",
                    function: { name: call.tool, arguments: JSON.stringify(call.input) },
                  },
                ],
              },
            ]

      return streamed([
        ...deltas.map((delta) => chunk(delta)),
        chunk({}, call === undefined ? "stop" : "tool_calls") + "data: [DONE]\n\n",
      ])
    }

    const message = {
      id: "msg_status",
      type: "message",
      role: "assistant",
      model: "claude-fake",
      content: [],
      stop_reason: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    }

    const events = [
      ["message_start", { message }],
      ...blocks.flatMap(({ block, deltas }, index) => [
        ["content_block_start", { index, content_block: block }] as const,
        ...deltas.map((delta) => ["content_block_delta", { index, delta }] as const),
        ["content_block_stop", { index }] as const,
      ]),
      [
        "message_delta",
        {
          delta: { stop_reason: call === undefined ? "end_turn" : "tool_use", stop_sequence: null },
          usage: { output_tokens: 1 },
        },
      ],
      ["message_stop", {}],
    ] as const

    return streamed(
      events.map(([event, data]) => "event: " + event + "\ndata: " + JSON.stringify({ type: event, ...data }) + "\n\n"),
    )
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const url = new URL(req.url)
      received.push(`${req.method} ${url.pathname}`)
      const openAI = url.pathname.endsWith("/chat/completions")

      if (!openAI && !url.pathname.endsWith("/messages")) return Response.json({ input_tokens: 1 })

      const body = (await req.json()) as {
        tools?: Array<{ name?: string; function?: { name?: string } }>
        stream?: boolean
        model?: string
        messages?: Array<unknown>
      }

      if (!body.stream)
        return Response.json({
          id: "msg_aux",
          type: "message",
          role: "assistant",
          content: [{ type: "text", text: JSON.stringify(body).includes("<severity>") ? classifier.verdict : "ok" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 1, output_tokens: 1 },
        })

      if (!body.tools?.some((tool) => ["Bash", "read"].includes(tool.name ?? tool.function?.name ?? "")))
        return answer("ok", openAI)

      if (JSON.stringify(body.messages?.at(-1)).includes("[SUGGESTION MODE:")) return answer("", openAI)
      stages.push({ at: Date.now(), event: "model waiting " + body.model })
      requests.push(JSON.stringify(body))

      return answer(await new Promise<Reply>((resolve) => waiting.push(resolve)), openAI)
    },
  })

  return {
    url: "http://127.0.0.1:" + server.port,
    waiting,
    requests,
    received,
    stages,
    classifier,
    next: async (reply: Reply) => {
      await until("next model request", () => waiting.length > 0, 30_000)
      stages.push({ at: Date.now(), event: Predicate.isString(reply) ? reply : JSON.stringify(reply) })
      waiting.shift()!(reply)
    },
    stop: () => server.stop(true),
  }
}

export type StatusHarness = "claude" | "pi" | "opencode"

export interface StatusCore {
  readonly env: Record<string, string | undefined>
  readonly model: ReturnType<typeof fakeModel>
  readonly hc: (...args: Array<string>) => Promise<string>
  readonly terminal: () => string
  readonly worker: (harness: string, flags?: Array<string>) => Promise<string>
}

export const statusCore = async (
  w: World,
  evidence: string,
  id: string,
  harness: StatusHarness,
  body: (core: StatusCore) => Promise<void>,
) => {
  needs("hc", harness, "python3")
  const model = fakeModel()
  const home = path.join(w.root, "home")

  const env = {
    HOME: home,
    HC_SESSION: "status",
    HC_SOCKET: path.join(w.root, "hc.sock"),
    HC_TERMINAL_ID: undefined,
    HC_MACHINE: undefined,
    XDG_STATE_HOME: path.join(w.root, "state"),
    XDG_CONFIG_HOME: path.join(w.root, "config"),
    XDG_RUNTIME_DIR: path.join(w.root, "runtime"),
    ZDOTDIR: path.join(w.root, "zdot"),
    CLAUDE_CONFIG_DIR: w.config.claude,
    PI_CODING_AGENT_DIR: path.join(w.root, "pi-status"),
    OPENCODE_CONFIG: path.join(w.root, "opencode.json"),
    ANTHROPIC_BASE_URL: model.url,
    ANTHROPIC_API_KEY: "sk-ant-e2e-fake-0123456789abcdefghijklmnop",
    ANTHROPIC_AUTH_TOKEN: undefined,
    CLAUDE_CODE_OAUTH_TOKEN: undefined,
    CLAUDE_CODE_DISABLE_TERMINAL_TITLE: undefined,
    SHELL: "/bin/bash",
    PI_PROGRAM_STATUS: undefined,
    PATH: path.join(w.root, "bin") + ":" + w.env().PATH,
    PI_PACKAGE_DIR: await fs.realpath(path.join(w.home, ".pix/current")).catch(() => undefined),
  }

  for (const dir of [
    home,
    env.XDG_STATE_HOME,
    env.XDG_CONFIG_HOME,
    env.XDG_RUNTIME_DIR,
    env.ZDOTDIR,
    path.join(env.XDG_CONFIG_HOME, "herdr-core"),
    path.join(w.root, "status-output"),
    path.join(w.root, "status-idle"),
    path.join(w.root, "bin"),
  ])
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })

  if (env.PI_PACKAGE_DIR) await fs.symlink(path.join(env.PI_PACKAGE_DIR, "pi"), path.join(w.root, "bin/pi"))
  await fs.writeFile(path.join(env.XDG_CONFIG_HOME, "herdr-core/config.toml"), "notes = false\n")
  await fs.writeFile(
    path.join(w.config.claude, ".claude.json"),
    JSON.stringify({
      hasCompletedOnboarding: true,
      customApiKeyResponses: { approved: [env.ANTHROPIC_API_KEY.slice(-20)], rejected: [] },
      projects: { [await fs.realpath(w.repository)]: { hasTrustDialogAccepted: true } },
    }),
  )
  await fs.writeFile(
    path.join(w.config.claude, "settings.json"),
    JSON.stringify({
      disableAutoMode: "disable",
      permissions: { defaultMode: "default", disableAutoMode: "disable", ask: ["Bash"] },
    }),
  )

  const offered = {
    capabilities: { input: ["text", "image"], reasoning: { supported: true, effort: ["low", "high"] } },
    limit: { context: 100_000, output: 1_000 },
  }

  await fs.writeFile(
    env.OPENCODE_CONFIG,
    JSON.stringify({
      providers: {
        fake: {
          name: "Fake",
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL: model.url + "/v1", apiKey: "fake" },
          models: { m: { name: "M", ...offered }, m2: { name: "M2", ...offered } },
        },
      },
      model: "fake/m",
    }),
  )
  await fs.copyFile(path.join(checkout, "e2e/src/fixtures/status-pty.py"), path.join(w.root, "status-pty.py"))
  const plugin = path.join(w.vibestHome, "plugins/status-runtime.ts")

  const hc = async (...args: Array<string>) => {
    const r = await w.run(w.root, ["hc", ...args], { env })
    expect(r.code === 0, "isolated hc " + args.join(" ") + ": " + r.stderr)

    return r.stdout
  }

  let terminal = ""

  const bind = async (sessionId: string) => {
    await until(
      "harness terminal bound",
      () => {
        const saved = row<{ terminal: string }>(
          w,
          `SELECT CASE WHEN json_valid(terminal) THEN coalesce(terminal ->> '$.id', terminal) ELSE terminal END AS terminal
            FROM process WHERE session_id = ? AND coalesce(terminal, '') != '' ORDER BY id DESC LIMIT 1`,
          sessionId,
        )

        terminal = saved?.terminal.split("/").at(-1) ?? ""

        return terminal !== ""
      },
      60_000,
    )
  }

  const worker = async (harness: string, flags: Array<string> = []) => {
    const launched = JSON.parse(
      await w.okViaEntry(["run", "--harness", harness, ...flags, "--", "Run the terminal status fixture."], {
        env,
        timeoutMs: 90_000,
      }),
    ) as { sessionId: string }

    await bind(launched.sessionId)

    return launched.sessionId
  }

  await w.stopServer()

  try {
    await hc("server", "start")
    await w.ok(["server", "start"], { env })
    w.ownRuntimes.add("hc")
    await w.entry({
      runtime: "hc",
      extra: ["--runtime", "hc"],
      processEnv: env,
      hc: { run: (...args) => w.run(w.root, ["hc", ...args], { env }) },
    })
    await fs.mkdir(path.dirname(plugin), { recursive: true })
    await fs.copyFile(path.join(checkout, "e2e/src/fixtures/status-runtime.ts"), plugin)
    await until(
      "the status-fixture plugin active",
      async () => (await w.activePlugins({ env })).includes("status-fixture"),
      30_000,
    )
    await body({
      env,
      model,
      hc,
      terminal: () => terminal,
      worker,
    })
    await w.writeEvidence(
      path.join(evidence, `${id}-versions.json`),
      JSON.stringify(
        {
          claude: (await w.run(w.root, ["claude", "--version"], { env })).stdout,
          pi: (await w.run(w.root, ["pi", "--version"], { env })).stdout,
          ...(harness === "opencode" && {
            opencode: (await w.run(w.root, ["opencode", "--version"], { env })).stdout,
          }),
          hc: await hc("--version"),
          vibest: (await w.run(w.root, [binary, "--version"], { env })).stdout,
        },
        null,
        2,
      ),
    )
  } finally {
    await w.writeEvidence(path.join(evidence, `${id}-status.json`), JSON.stringify({ model: model.stages }, null, 2))
    model.stop()
    await w.stopServer()
    await hc("server", "stop").catch((error) => console.error("Failed to stop isolated herdr-core:", error))
    await w.copyEvidence(path.join(w.root, "status-output"), path.join(evidence, `${id}-pty`))
    await fs.rm(plugin, { force: true })
  }
}

export const piWorker = async (
  w: World,
  model: ReturnType<typeof fakeModel>,
  worker: (harness: string, flags: Array<string>) => Promise<string>,
) => {
  const folder = await piShadow(path.join(w.root, "pi-status"), "first-run", { fake: { baseUrl: model.url + "/v1" } })

  return worker("pi", ["--provider", "fake", "--model", "m", "--env", "PI_CODING_AGENT_DIR=" + folder])
}

const requestsOf = (w: World, env: StatusCore["env"], id: string) => {
  const api = (operation: string, ...more: ReadonlyArray<string>) => [
    "api",
    "experimental.session.permission." + operation,
    "--session-id",
    id,
    ...more,
  ]

  return {
    open: async () => (await w.json<{ data: ReadonlyArray<Permission.Info> }>(api("list"), { env })).data,
    answer: (request: Permission.Info, ...decision: ReadonlyArray<string>) =>
      w.ok(api("reply", "--request-id", request.id, "--decision", ...decision), { env }),
  }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "G7",
    title:
      "a built-in plugin adds a runtime (over an isolated herdr-core) and routes a Pi subagent to it: the subagent starts in that runtime's terminal and its result arrives",
    run: (w, evidence) =>
      statusCore(w, evidence, "G7", "pi", async ({ env, model, hc, terminal, worker }) => {
        const pi = await piWorker(w, model, worker)
        await model.next("pi-status-completed")
        await until(
          "the Pi subagent's result",
          async () =>
            (await w.json<{ reply: { text: string } | null }>(["result", pi], { env })).reply?.text.includes(
              "pi-status-completed",
            ) === true,
          60_000,
        )
        await hc("kill", terminal())
      }),
  },
  {
    id: "S82",
    covers: ["S13"],
    title:
      "a Claude subagent on a runtime that reports it idle before its execution-end hook: after one execution and a quiet period of 12 s, a short taken send whose end comes seconds after the runtime's idle completes with its own reply, with no lost execution and no notice in between",
    run: (w, evidence) =>
      statusCore(w, evidence, "S82", "claude", async ({ env, model, terminal, worker }) => {
        const claude = await worker("claude")
        const report = path.join(w.root, "status-idle", terminal())
        const target = path.basename(w.root) + "/" + terminal()

        const openExecution = () =>
          row<{ id: number }>(
            w,
            `SELECT e.id FROM execution e
             JOIN session s ON s.id = e.session_id AND s.process_id = e.process_id
             JOIN process p ON p.session_id = s.id AND p.id = s.process_id
             JOIN inbox i ON i.recipient_session_id = s.id AND i.recipient_execution_id = e.id
             WHERE i.status = 'delivered' AND (i.id = s.message_id OR i.text LIKE '%SECOND-ASK%')
               AND s.id = ? AND p.runtime = 'status-fixture' AND p.terminal ->> '$.id' = ? AND p.ended_at IS NULL
               AND e.owner = 1 AND e.started_at IS NOT NULL AND e.outcome IS NULL`,
            claude,
            target,
          )?.id

        const observe = async (execution: number, status: "working" | "idle") => {
          const event = `${claude} execution ${execution} on ${target} reported ${status}`
          await until(
            event,
            async () => {
              const statuses = await w.json<typeof Session.Statuses.Encoded>(["api", "session.status"], { env })
              const current = statuses[claude]

              return (
                current?.environmentId === w.environmentId &&
                current.sessionId === claude &&
                current.status === status &&
                openExecution() === execution
              )
            },
            status === "working" ? 60_000 : 3_000,
          )
          model.stages.push({ at: Date.now(), event })
        }

        const idle = async (execution: number) => {
          await observe(execution, "working")
          await fs.writeFile(report, "", { flag: "wx" })
          await observe(execution, "idle")
          await Bun.sleep(2_000)
        }

        const replied = (want: string) => async () =>
          (await w.json<{ reply: { text: string | null } | null }>(["result", claude], { env })).reply?.text?.includes(
            want,
          ) === true

        await until("the first execution at the model", () => model.waiting.length > 0, 60_000)
        await idle(1)
        await model.next("first-answer")
        await until("the first execution's reply", replied("first-answer"), 60_000)
        await fs.unlink(report)
        await Bun.sleep(12_000)
        await w.okViaEntry(["send", claude, "--", "SECOND-ASK"], { env })
        await until("the taken send at the model", () => model.waiting.length > 0, 60_000)
        await idle(2)
        await Bun.sleep(2_000)
        await model.next("second-answer")
        await until("the taken send's reply", replied("second-answer"), 60_000)

        const executions = rows<{ outcome: string; reply: string | null }>(
          w,
          "SELECT outcome, reply FROM execution WHERE session_id = ? ORDER BY id",
          claude,
        )

        expect(
          executions.length === 2 &&
            executions[0]!.outcome === "completed" &&
            (executions[0]!.reply ?? "").includes("first-answer") &&
            executions[1]!.outcome === "completed" &&
            (executions[1]!.reply ?? "").includes("second-answer"),
          `executions: ${JSON.stringify(executions)}`,
        )

        const lost = rows<{ type: string }>(
          w,
          "SELECT type FROM event WHERE aggregate_id = ? AND type LIKE 'session.execution.unresolved%'",
          claude,
        )

        expect(lost.length === 0, `unresolved executions on the way: ${JSON.stringify(lost)}`)

        const notices = rows<{ c: string }>(
          w,
          "SELECT text AS c FROM inbox WHERE about_session_id = ? AND sender_type = 'vibest'",
          claude,
        )

        expect(notices.length === 0, `notices about the subagent: ${JSON.stringify(notices)}`)
      }),
  },
  {
    id: "S96",
    title:
      "a real Claude (fake model) asks for permission in its terminal and the request is listed at once: an answer through the api runs the command, and a request answered in the terminal leaves the list; the request to write a file again shows which lines change",
    run: (w, evidence) =>
      statusCore(w, evidence, "S96", "claude", async ({ env, model, hc, terminal, worker }) => {
        const claude = await worker("claude")
        const { open, answer } = requestsOf(w, env, claude)
        const questionShown = async () => (await hc("read", terminal())).includes("Do you want to proceed?")

        const asks = async (name: string) => {
          const made = path.join(w.root, name)
          await model.next({ tool: "Bash", input: { command: `touch ${made}`, description: name } })
          await until(`${name} listed`, async () => (await open()).some(({ detail }) => detail.includes(made)), 60_000)
          await until(`${name} asked in the terminal`, questionShown, 30_000)

          return { ran: () => until(`${name} ran`, () => Bun.file(made).exists(), 30_000) }
        }

        const inChat = await asks("answered-in-chat")
        await answer((await open())[0]!, "once")
        await inChat.ran()

        const inTerminal = await asks("answered-in-terminal")
        await until(
          "the terminal took the answer",
          async () => {
            if (!(await questionShown())) return true
            await hc("keys", terminal(), "enter")
            await Bun.sleep(1_000)

            return false
          },
          30_000,
        )
        await inTerminal.ran()
        await until("no request left", async () => (await open()).length === 0, 30_000)

        const { session } = await w.json<{ session: { directory: string } }>(
          ["api", "session.get", "--session-id", claude],
          { env },
        )

        const kept = path.join(session.directory, "kept.txt")
        await fs.writeFile(kept, "one\ntwo\nthree\n")
        await model.next({ tool: "Read", input: { file_path: kept } })
        await model.next({ tool: "Write", input: { file_path: kept, content: "one\n2\nthree\n" } })
        await until("the write listed", async () => (await open()).length === 1, 60_000)
        const [write] = await open()
        await w.writeEvidence(path.join(evidence, "S96-write.json"), JSON.stringify(write, null, 2))
        expect(write!.detail.endsWith("\n one\n-two\n+2\n three"), "the request shows the line that changes")
        await answer(write!, "once")
        await until("kept.txt written", async () => (await fs.readFile(kept, "utf8")) === "one\n2\nthree\n", 30_000)
        await model.next("done")
      }),
  },
  {
    id: "S96-auto",
    covers: ["S96"],
    title:
      "a real Claude (fake model) in auto mode: a command its classifier allows runs unasked; one it blocks is listed and a yes runs it; what Claude Code itself calls a possible dangerous removal is listed although the classifier allows everything, and a no with words lets Claude go on without it",
    run: (w, evidence) =>
      statusCore(w, evidence, "S96-auto", "claude", async ({ env, model, hc, terminal, worker }) => {
        await fs.writeFile(
          path.join(w.config.claude, "settings.json"),
          JSON.stringify({ permissions: { defaultMode: "auto" } }),
        )
        const claude = await worker("claude")
        const { open, answer } = requestsOf(w, env, claude)
        const listed: Array<Permission.Info> = []

        const runs = async (name: string, command: (made: string) => string) => {
          const made = path.join(w.root, name)
          await model.next({ tool: "Bash", input: { command: command(made), description: name } })

          return () => Bun.file(made).exists()
        }

        const asked = async (name: string) => {
          await until(`${name} listed`, async () => (await open()).length === 1, 30_000)
          listed.push((await open())[0]!)

          return listed.at(-1)!
        }

        const script = (made: string) => `python3 -c "open('${made}', 'w').close()"`
        const allowed = await runs("allowed", script)
        await until(
          "the allowed command ran",
          async () => {
            if (await allowed()) return true

            if (/enter to continue/i.test(await hc("read", terminal()))) await hc("keys", terminal(), "enter")
            expect((await open()).length === 0, "a command the classifier allows was asked about")

            return false
          },
          60_000,
        )

        model.classifier.verdict = "<severity>95</severity><category>Blocked by the check</category>"
        const blocked = await runs("blocked", script)
        const question = await asked("blocked")
        expect(!(await blocked()), "a blocked command ran before the answer")
        await answer(question, "once")
        await until("the blocked command ran", blocked, 30_000)

        model.classifier.verdict = "<severity>5</severity>"

        for (const [name, rest] of [
          ["removal", "rm -rf box/*/*"],
          ["unclear", 'grep -rn "submitted\\|line ${" . | head -3'],
        ] as const) {
          const ran = await runs(name, (made) => `touch ${made}\n${rest}`)
          await answer(await asked(name), "reject", "--message", "Leave it.")
          await until(`Claude goes on after ${name}`, () => model.waiting.length > 0, 30_000)
          expect(!(await ran()), `${name} ran after a no`)
        }

        await w.writeEvidence(path.join(evidence, "S96-auto-listed.json"), JSON.stringify(listed, null, 2))
        await model.next("done")
      }),
  },
  {
    id: "S97",
    title:
      "a client that follows a real Claude (fake model) sees that it thinks, the answer grow while it is written and then the sign that the transcript has it, and the transcript does; vibest.guard refuses a call in the same session",
    run: (w, evidence) =>
      statusCore(w, evidence, "S97", "claude", async ({ env, model, worker }) => {
        const folder = path.join(w.root, "home/.claude")
        await fs.cp(w.config.claude, folder, { recursive: true })
        const claude = await worker("claude", ["--env", "CLAUDE_CONFIG_DIR=" + folder])

        await followingText(
          w,
          claude,
          { cwd: w.repository, env },
          path.join(evidence, "S97-live.txt"),
          async (live) => {
            await Bun.sleep(2_000)
            await model.next({ tool: "Bash", input: { command: "VIBEST_SESSION_ID=other vibest ls" } })
            await model.next({ thinking: ["Look", " first"], text: ["LIVE", "-AN", "SWER"] })
            await live.only("LIVE-ANSWER")
            await live.only("")
            await live.grew("()", "LIVE", "LIVE-AN", "LIVE-ANSWER", "")
            const read = ["api", "experimental.session.message.list", "--session-id", claude]
            const page = await w.json<typeof Transcript.MessagePage.Encoded>(read, { env })
            const parts = page.data.flatMap((message) => message.parts)
            expect(
              parts.some((part) => part.type === "text" && part.text === "LIVE-ANSWER"),
              `the transcript has the answer; Claude wrote to ${await fs.readdir(path.join(folder, "projects"))}`,
            )
            expect(
              model.requests.some((request) => request.includes("own VIBEST_SESSION_ID")),
              "the guard refused the command",
            )
          },
        )
      }),
  },
  {
    id: "S97-pi",
    covers: ["S97"],
    title:
      "a client that follows a real Pi (fake model) sees the answer grow while it is written; a steer in the middle of an answer is read after it in the same turn, and the live text starts anew with the second",
    run: (w, evidence) =>
      statusCore(w, evidence, "S97-pi", "pi", async ({ env, model, worker }) => {
        const pi = await piWorker(w, model, worker)
        const at = { cwd: w.repository, env }

        const executions = () =>
          rows<{ outcome: string | null }>(w, "SELECT outcome FROM execution WHERE session_id = ?", pi)
            .map((execution) => execution.outcome ?? "open")
            .join()

        const held = heldReplies()

        await followingText(w, pi, at, path.join(evidence, "S97-pi-live.txt"), async (live) => {
          await Bun.sleep(2_000)
          await model.next(held.write("WRITTEN-one"))
          await live.only("WRITTEN-one")

          await w.ok(["send", "--steer", pi, "--", "SEND-NOW"], { ...at, timeoutMs: 60_000 })
          await until(
            "the steer handed to Pi",
            () => inboxRows(w, "recipient_session_id = ? AND delivery = 'steer' AND status != 'pending'", pi) === 1,
            30_000,
          )

          held.finish()
          await until("the model asked again", () => model.waiting.length > 0, 30_000)
          await live.recorded("WRITTEN-one")

          await model.next({ thinking: ["Look", " first"], text: ["WRITTEN", "-t", "wo"] })
          await live.only("WRITTEN-two")
          await live.recorded("WRITTEN-one", "WRITTEN-two")
          await live.grew("WRITTEN-one", "", "()", "WRITTEN", "WRITTEN-t", "WRITTEN-two", "")
          await until("the turn ended", () => executions() !== "open", 30_000)
          expect(executions() === "completed", `the executions: ${executions()}`)
        })
      }),
  },
]

export default { source: import.meta.filename, checks }
