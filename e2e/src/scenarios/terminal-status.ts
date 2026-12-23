import fs from "node:fs/promises"
import path from "node:path"

import type { Request } from "@vibest/schema/request"
import type { Session } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import { Predicate, type Schema } from "effect"

import type { Check } from "../check.ts"
import { heldReplies, sseHeaders } from "../fake-model.ts"
import { followingText } from "../live-text.ts"
import { sessionChat } from "../session-chat.ts"
import { binary, checkout, expect, needs, row, rows, until, type World } from "../world.ts"
import { piShadow } from "../world/shadow.ts"
import { inboxRows } from "./delivery.ts"

type Reply = string | ReadableStream<Uint8Array> | { tool: string; input: Schema.JsonObject } | { error: string }

const fakeModel = () => {
  const waiting: Array<(reply: Reply) => void> = []
  const stages: Array<{ at: number; event: string }> = []
  let sequence = 0

  const answer = (reply: Reply, openAI = false) => {
    if (reply instanceof ReadableStream) return new Response(reply, { headers: sseHeaders })

    if (!Predicate.isString(reply) && "error" in reply)
      return Response.json(
        { type: "error", error: { type: "authentication_error", message: reply.error } },
        { status: 401 },
      )
    const text = Predicate.isString(reply)

    const block = text
      ? { type: "text", text: "" }
      : { type: "tool_use", id: "toolu_status_" + ++sequence, name: reply.tool, input: {} }

    const delta = text
      ? { type: "text_delta", text: reply }
      : { type: "input_json_delta", partial_json: JSON.stringify(reply.input) }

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

      const delta = Predicate.isString(reply)
        ? { role: "assistant", content: reply }
        : {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call_" + sequence,
                type: "function",
                function: { name: reply.tool, arguments: JSON.stringify(reply.input) },
              },
            ],
          }

      return new Response(chunk(delta) + chunk({}, text ? "stop" : "tool_calls") + "data: [DONE]\n\n", {
        headers: { "content-type": "text/event-stream" },
      })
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
      ["content_block_start", { index: 0, content_block: block }],
      ["content_block_delta", { index: 0, delta }],
      ["content_block_stop", { index: 0 }],
      [
        "message_delta",
        { delta: { stop_reason: text ? "end_turn" : "tool_use", stop_sequence: null }, usage: { output_tokens: 1 } },
      ],
      ["message_stop", {}],
    ] as const

    return new Response(
      events
        .map(([event, data]) => "event: " + event + "\ndata: " + JSON.stringify({ type: event, ...data }) + "\n\n")
        .join(""),
      { headers: { "content-type": "text/event-stream" } },
    )
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const url = new URL(req.url)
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
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 1, output_tokens: 1 },
        })

      if (!body.tools?.some((tool) => ["Bash", "read"].includes(tool.name ?? tool.function?.name ?? "")))
        return answer("ok", openAI)

      if (JSON.stringify(body.messages?.at(-1)).includes("[SUGGESTION MODE:")) return answer("", openAI)
      stages.push({ at: Date.now(), event: "model waiting " + body.model })

      return answer(await new Promise<Reply>((resolve) => waiting.push(resolve)), openAI)
    },
  })

  return {
    url: "http://127.0.0.1:" + server.port,
    waiting,
    stages,
    next: async (reply: Reply) => {
      await until("next model request", () => waiting.length > 0, 30_000)
      stages.push({ at: Date.now(), event: Predicate.isString(reply) ? reply : JSON.stringify(reply) })
      waiting.shift()!(reply)
    },
    stop: () => server.stop(true),
  }
}

const statusCore = async (
  w: World,
  evidence: string,
  id: string,
  harness: "claude" | "pi",
  body: (t: {
    readonly env: Record<string, string | undefined>
    readonly model: ReturnType<typeof fakeModel>
    readonly hc: (...args: Array<string>) => Promise<string>
    readonly terminal: () => string
    readonly worker: (harness: string, flags?: Array<string>) => Promise<string>
  }) => Promise<void>,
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
    ANTHROPIC_BASE_URL: model.url,
    ANTHROPIC_API_KEY: "sk-ant-e2e-fake-0123456789abcdefghijklmnop",
    ANTHROPIC_AUTH_TOKEN: undefined,
    CLAUDE_CODE_OAUTH_TOKEN: undefined,
    CLAUDE_CODE_DISABLE_TERMINAL_TITLE: undefined,
    SHELL: "/bin/sh",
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
    await fs.rm(plugin)
  }
}

const piWorker = async (
  w: World,
  model: ReturnType<typeof fakeModel>,
  worker: (harness: string, flags: Array<string>) => Promise<string>,
) => {
  const folder = await piShadow(path.join(w.root, "pi-status"), "first-run", {
    fake: { baseUrl: model.url + "/v1", models: ["m", "m2"] },
  })

  return worker("pi", ["--provider", "fake", "--model", "m", "--env", "PI_CODING_AGENT_DIR=" + folder])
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
      "a real Claude (fake model) asks for permission in its terminal and the request is listed at once: an answer through the api runs the command, and a request answered in the terminal leaves the list",
    run: (w, evidence) =>
      statusCore(w, evidence, "S96", "claude", async ({ env, model, hc, terminal, worker }) => {
        const claude = await worker("claude")

        const open = async () =>
          (
            await w.json<{ data: ReadonlyArray<Request.Info> }>(
              ["api", "experimental.session.requests", "--session-id", claude],
              { env },
            )
          ).data

        const questionShown = async () => (await hc("read", terminal())).includes("Do you want to proceed?")

        const asks = async (name: string) => {
          const made = path.join(w.root, name)
          await model.next({ tool: "Bash", input: { command: `touch ${made}`, description: name } })
          await until(
            `${name} listed`,
            async () => (await open()).some(({ asked }) => asked.type === "permission" && asked.detail.includes(made)),
            60_000,
          )
          await until(`${name} asked in the terminal`, questionShown, 30_000)

          return { ran: () => until(`${name} ran`, () => Bun.file(made).exists(), 30_000) }
        }

        const inChat = await asks("answered-in-chat")
        const [request] = await open()
        await w.ok(
          [
            "api",
            "experimental.session.answer",
            "--session-id",
            claude,
            "--request-id",
            request!.requestId,
            "--data",
            JSON.stringify({ type: "option", optionId: "allow" }),
          ],
          { env },
        )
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
        await model.next("done")
      }),
  },
  {
    id: "S97",
    title:
      "a client that follows a real Claude (fake model) gets the answer while it is written and then the sign that the transcript has it, and the transcript does; vibest.guard refuses a call in the same session",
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
            await model.next("LIVE-ANSWER")
            await until(
              "the answer written live",
              async () => (await live.lines()).some((line) => line.includes("LIVE-ANSWER")),
              30_000,
            )
            await live.only("")
            const read = ["api", "experimental.session.transcript", "--session-id", claude]
            const page = await w.json<typeof Transcript.Page.Encoded>(read, { env })
            const parts = page.messages.flatMap((message) => message.parts)
            expect(
              parts.some((part) => part.type === "text" && part.text === "LIVE-ANSWER"),
              `the transcript has the answer; Claude wrote to ${await fs.readdir(path.join(folder, "projects"))}`,
            )
            const step = parts.find((part) => part.type === "dynamic-tool")
            const opened = await w.ok([...read, "--part", step?.callProviderMetadata.vibest.ref ?? ""], { env })
            expect(opened.includes("own VIBEST_SESSION_ID"), "the guard refused the command")
          },
        )
      }),
  },
  {
    id: "S97-pi",
    covers: ["S97"],
    title:
      "a client that follows a real Pi (fake model) gets the answer while it is written; a waiting message sent now, in the middle of that answer, is read after it in the same turn: the first answer stands once in the transcript and the live text starts anew with the second",
    run: (w, evidence) =>
      statusCore(w, evidence, "S97-pi", "pi", async ({ env, model, worker }) => {
        const pi = await piWorker(w, model, worker)
        const at = { cwd: w.repository, env }

        const session = (operation: string, ...flags: ReadonlyArray<string>) =>
          ["api", `experimental.session.${operation}`, "--session-id", pi].concat(flags)

        const said = async () =>
          (await w.json<typeof Transcript.Page.Encoded>(session("transcript"), at)).messages
            .flatMap((message) => message.parts)
            .flatMap((part) => (part.type === "text" && /WRITTEN|SEND-NOW/.test(part.text) ? [part.text] : []))
            .join()

        const executions = () =>
          rows<{ outcome: string | null }>(w, "SELECT outcome FROM execution WHERE session_id = ?", pi)
            .map((execution) => execution.outcome ?? "open")
            .join()

        const held = heldReplies()

        await followingText(w, pi, at, path.join(evidence, "S97-pi-live.txt"), async (live) => {
          await Bun.sleep(2_000)
          await model.next(held.write("WRITTEN-one"))
          await live.only("WRITTEN-one")

          await w.ok(["send", pi, "--", "SEND-NOW"], at)
          const { data } = await w.json<{ data: ReadonlyArray<Session.QueuedMessage> }>(session("queue"), at)
          expect(data.length === 1, `the queue: ${JSON.stringify(data)}`)
          const taken = ["--message-id", String(data[0]!.messageId)]
          const back = await w.json<Session.TakenBack>(session("takeBack", ...taken), at)
          await w.ok(["send", "--steer", pi, "--", back.text], { ...at, timeoutMs: 60_000 })
          await until(
            "the steer handed to Pi",
            () => inboxRows(w, "recipient_session_id = ? AND delivery = 'steer' AND status != 'pending'", pi) === 1,
            30_000,
          )

          held.finish()
          await until("the model asked again", () => model.waiting.length > 0, 30_000)
          await live.only("")
          const between = await said()
          expect(between === "WRITTEN-one,SEND-NOW", `the transcript after the first answer: ${between}`)

          await model.next(held.write("WRITTEN-two"))
          await live.only("WRITTEN-two")
          held.finish()
          await live.only("")
          await until("the turn ended", () => executions() !== "open", 30_000)
          const whole = await said()
          expect(whole === "WRITTEN-one,SEND-NOW,WRITTEN-two", `the transcript: ${whole}`)
          expect(executions() === "completed", `the executions: ${executions()}`)
        })
      }),
  },
  {
    id: "S98",
    title:
      "a real Claude (fake model) reports its model, how full its context is and its commands; a new effort and a new model given through the api are what it goes on with, and Claude keeps the model as the person's default; a model the person's own hook refuses fails with that reason; a command given while Claude works runs after the turn",
    run: (w, evidence) =>
      statusCore(w, evidence, "S98", "claude", async ({ env, model, worker }) => {
        const settings = path.join(w.config.claude, "settings.json")
        const kept = async () => JSON.parse(await fs.readFile(settings, "utf8")) as Schema.JsonObject
        const switches = path.join(w.root, "switches")

        const refusal = {
          type: "command",
          command: `tee -a '${switches}' | grep -q '"requested_model": *"sonnet"' || exit 0; echo 'not on this machine' >&2; exit 2`,
        }

        await fs.writeFile(
          settings,
          JSON.stringify({
            ...(await kept()),
            hooks: { PreModelSwitch: [{ hooks: [refusal] }] },
          }),
        )
        await fs.mkdir(path.join(w.config.claude, "commands"), { recursive: true })
        await fs.writeFile(path.join(w.config.claude, "commands/again.md"), "Say it again.")

        const claude = await worker("claude")
        const at = { cwd: w.repository, env }
        const chat = sessionChat(w, claude, at)
        await model.next("ready")

        const first = await chat.until(
          "what Claude runs with",
          (known) => known.model !== null && known.context !== null && known.commands.length > 0,
        )

        const listed = await w.json<{ data: ReadonlyArray<{ modelId: string }> }>(
          ["api", "harness.models", "--harness", "claude"],
          at,
        )

        await w.writeEvidence(path.join(evidence, "S98-chat.json"), JSON.stringify({ first, listed }, null, 2))
        expect(first.changes === "default", `a change reaches: ${first.changes}`)
        expect(
          first.commands.some(({ name }) => name === "again") && first.terminalCommands.includes("model"),
          "the chat offers the person's command and leaves /model to its menu",
        )

        const pick = (name: string) =>
          chat.outcome({
            type: "model",
            provider: null,
            model: listed.data.find(({ modelId }) => modelId.includes(name))?.modelId ?? name,
          })

        const record = chat.recorder(path.join(evidence, "S98-changes.json"))

        const printed = async () => {
          const projects = path.join(w.config.claude, "projects")
          const files = (await fs.readdir(projects, { recursive: true })).filter((file) => file.endsWith(".jsonl"))
          const texts = await Promise.all(files.map((file) => fs.readFile(path.join(projects, file), "utf8")))

          return { rows: texts.flatMap((text) => text.split("\n").filter((row) => row.includes("local-command"))) }
        }

        const effort = await record("effort", chat.outcome({ type: "effort", effort: "low" }))
        await chat.until("the new effort", (now) => now.effort === "low")
        const haiku = await record("haiku", pick("haiku"))
        await record(
          "switches",
          fs.readFile(switches, "utf8").then((asked) => ({ asked })),
        )
        await chat.until("the new model", (now) => now.model?.model.includes("haiku") === true)
        const sonnet = await record("sonnet", pick("sonnet"))
        await record("printed", printed())
        const after = await chat.until("the model Claude stays on", (now) => now.model !== null)
        const saved = await record("saved", kept())

        await w.ok(["send", claude, "--", "Go on."], at)
        await until("Claude at work", () => model.waiting.length > 0, 30_000)
        const asked = model.stages.at(-1)?.event

        const command = await record(
          "command",
          chat.afterTurn({ type: "command", name: "again", args: "" }, () => model.next("on the new model")),
        )

        await model.next("the command ran")
        expect(effort?.status === "done" && haiku?.status === "done", "the changes are done")
        expect(
          sonnet?.status === "failed" && sonnet.text?.includes("not on this machine") === true,
          `the refused model: ${JSON.stringify(sonnet)}`,
        )
        expect(after.model?.model.includes("haiku") === true, `Claude left its model: ${JSON.stringify(after.model)}`)
        expect(JSON.stringify(saved.model).includes("haiku"), "Claude did not keep the model as the default")
        expect(asked?.includes("haiku") === true, `the next turn: ${asked}`)
        expect(command?.status === "done", `the command after the turn: ${JSON.stringify(command)}`)
      }),
  },
  {
    id: "S98-pi",
    covers: ["S98"],
    title:
      "a real Pi (fake model) reports its model and its commands; compacting a conversation that is too short fails with Pi's reason; a model given through the api is what it goes on with, and a skill given while Pi works reaches the model after the turn",
    run: (w, evidence) =>
      statusCore(w, evidence, "S98-pi", "pi", async ({ env, model, worker }) => {
        const pi = await piWorker(w, model, worker)
        const at = { cwd: w.repository, env }
        const chat = sessionChat(w, pi, at)
        await model.next("ready")

        const first = await chat.until(
          "what Pi runs with",
          (known) => known.model?.model === "m" && known.commands.some(({ name }) => name.startsWith("skill:")),
        )

        await w.writeEvidence(path.join(evidence, "S98-pi-chat.json"), JSON.stringify(first, null, 2))
        expect(first.changes === "session", `a change reaches: ${first.changes}`)

        const record = chat.recorder(path.join(evidence, "S98-pi-changes.json"))
        const compact = await record("compact", chat.outcome({ type: "command", name: "compact", args: "" }))
        const changed = await record("changed", chat.outcome({ type: "model", provider: "fake", model: "m2" }))
        await chat.until("the new model", (known) => known.model?.model === "m2")

        await w.ok(["send", pi, "--", "Go on."], at)
        await until("Pi at work", () => model.waiting.length > 0, 30_000)
        const name = first.commands.find((command) => command.name.startsWith("skill:"))!.name

        const skill = await record(
          "skill",
          chat.afterTurn({ type: "command", name, args: "" }, () => model.next("on the new model")),
        )

        await model.next("the skill is read")

        const asked = model.stages.filter(({ event }) => event.startsWith("model waiting")).map(({ event }) => event)
        expect(
          compact?.status === "failed" && compact.text?.includes("compact") === true,
          `compacting a short conversation: ${JSON.stringify(compact)}`,
        )
        expect(changed?.status === "done" && skill?.status === "done", "the model and the skill are done")
        expect(asked.slice(-2).join() === "model waiting m2,model waiting m2", `the turns: ${asked.join()}`)
      }),
  },
]

export default { source: import.meta.filename, checks }
