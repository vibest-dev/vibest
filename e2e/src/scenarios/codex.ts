import fs from "node:fs/promises"
import path from "node:path"

import type { Schema } from "effect"

import type { Check } from "../check.ts"
import { sseHeaders } from "../fake-model.ts"
import { type HarnessInfo, type HarnessModel, usable } from "../harness-info.ts"
import { expect, needs, row, rows, runId, SESSIONS, Skip, until, type World } from "../world.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"

type Execution = { id: number; outcome: string | null; reply: string | null; failure: string | null }

type Item = { type?: string; role?: string; content?: ReadonlyArray<{ text?: string }>; output?: unknown }

const event = (o: Schema.JsonObject) => `event: ${String(o.type)}\ndata: ${JSON.stringify(o)}\n\n`

const created = event({ type: "response.created", response: { id: "resp" } })

const completed = event({
  type: "response.completed",
  response: { id: "resp", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } },
})

const reply = (text: string) =>
  created +
  event({
    type: "response.output_item.done",
    item: { type: "message", role: "assistant", id: "msg", content: [{ type: "output_text", text }] },
  }) +
  completed

const shell = (cmd: string) =>
  created +
  event({
    type: "response.output_item.done",
    item: {
      type: "function_call",
      id: "fc",
      call_id: "call-guard",
      name: "exec_command",
      arguments: JSON.stringify({ cmd }),
    },
  }) +
  completed

const userTexts = (input: ReadonlyArray<Item>) =>
  input.flatMap((item) =>
    item.type === "message" && item.role === "user" ? (item.content ?? []).map((c) => c.text ?? "") : [],
  )

const fakeCodexModel = (ran: string) => {
  const requests: Array<ReadonlyArray<Item>> = []

  const answer = (input: ReadonlyArray<Item>, signal: AbortSignal): Response => {
    const task = userTexts(input).at(-1) ?? ""
    const toolDone = input.at(-1)?.type === "function_call_output"
    const sse = (body: string) => new Response(body, { headers: sseHeaders })

    if (task.includes("cx-fail"))
      return Response.json(
        { error: { message: "the fake model refuses cx-fail", type: "invalid_request_error" } },
        { status: 400 },
      )

    if (task.includes("cx-first")) return sse(reply("CX-FIRST-DONE"))

    if (task.includes("cx-guard"))
      return sse(
        toolDone
          ? reply("CX-GUARD-DONE")
          : shell(`curl --unix-socket "$VIBEST_HOME/vibest.sock" http://vibest/api/hook/codex/ready > ${ran}`),
      )

    if (task.includes("cx-resume"))
      return sse(reply(userTexts(input).some((t) => t.includes("cx-first")) ? "CX-REMEMBERS" : "CX-FORGOT"))

    if (task.includes("cx-hold"))
      return new Response(
        new ReadableStream({
          start: (c) => {
            c.enqueue(new TextEncoder().encode(created))
            signal.addEventListener("abort", () => {
              try {
                c.close()
              } catch {}
            })
          },
        }),
        { headers: sseHeaders },
      )

    return sse(reply(task.includes("cx-after") ? "CX-AFTER" : "ok"))
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      if (req.method !== "POST") return Response.json({ data: [], models: [] })
      const { input = [] } = (await req.json()) as { input?: ReadonlyArray<Item> }
      requests.push(input)

      return answer(input, req.signal)
    },
  })

  return { requests, url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) }
}

const useFakeModel = (w: World, url: string) =>
  fs.writeFile(
    path.join(w.config.codex, "config.toml"),
    [
      'model = "fake-model"',
      'model_provider = "fake"',
      "",
      "[model_providers.fake]",
      'name = "fake"',
      `base_url = "${url}"`,
      'wire_api = "responses"',
      "",
    ].join("\n"),
  )

const codexWorld = async (w: World, name: string) => {
  needs("codex", "hc", "pi")
  const ran = path.join(w.root, `${name}-ran.txt`)
  const model = fakeCodexModel(ran)
  await useFakeModel(w, model.url)
  const env = { CODEX_HOME: w.config.codex }
  const repo = await project(w, name)
  await w.stopServer()

  const core = await isolatedCore(w, w.config.pi, name, env)
  w.ownRuntimes.add("hc")
  await w.entry({ cwd: repo, runtime: "hc", extra: ["--runtime", "hc"], hc: { run: core.hc }, name: `${name}-entry` })

  const start = (task: string) => runId(w, ["codex", "--runtime", "hc", "--", task], { cwd: repo, timeoutMs: 120_000 })

  const executions = (id: string) =>
    rows<Execution>(w, "SELECT id, outcome, reply, failure FROM execution WHERE session_id = ? ORDER BY id", id)

  const ended = (id: string, n: number) => {
    const all = executions(id)

    return all.length === n && all.at(-1)!.outcome != null
  }

  const send = (id: string, message: string) => w.ok(["send", id, "--", message], { cwd: repo })

  const harnessSessionId = (id: string) =>
    row<{ c: string | null }>(w, `SELECT s.harness_session_id AS c FROM ${SESSIONS} s WHERE id = ?`, id)?.c ?? null

  const close = async (ids: ReadonlyArray<string>) => {
    for (const id of ids) await w.vibest(["archive", id], { cwd: repo, timeoutMs: 60_000 })
    await w.stopServer()
    await core.stop()
    model.stop()
  }

  return { model, ran, repo, start, executions, ended, send, harnessSessionId, close }
}

type CodexWorld = Awaited<ReturnType<typeof codexWorld>>

const shown = (c: CodexWorld, id: string) =>
  JSON.stringify({ executions: c.executions(id), lastRequest: userTexts(c.model.requests.at(-1) ?? []).slice(-2) })

const waiter =
  (c: CodexWorld, id: string) =>
  (what: string, n: number, ms = 120_000) =>
    until(what, () => c.ended(id, n), ms).catch((e: Error) => {
      throw new Error(`${e.message}: ${shown(c, id)}`)
    })

const fullIntegration: Check = {
  id: "H25",
  title: `Codex on herdr-core with vibest's hooks: the first task completes with its reply; a send is typed as the next execution; a shell call vibest's guard refuses does not run and the session goes on; after vibest stop a send resumes the same Codex session, which still has its history; vibest interrupt ends an execution interrupted once the pane stops working, and a send made as soon as it returns is typed as its own execution; a model API error ends the execution lost, since Codex runs no hook for it, and the next send completes`,
  run: async (w) => {
    const c = await codexWorld(w, "cxhc")
    const ids: Array<string> = []

    try {
      const id = await c.start("cx-first")
      ids.push(id)
      const wait = waiter(c, id)

      await wait("the first execution", 1, 180_000)
      const first = c.executions(id)[0]!
      expect(first.outcome === "succeeded" && first.reply === "CX-FIRST-DONE", `first: ${shown(c, id)}`)

      const harnessSession = c.harnessSessionId(id)

      expect(harnessSession !== null, "no Codex session id was noted")

      await c.send(id, "cx-guard")
      await wait("the guarded execution", 2)

      const guarded = c.executions(id)[1]!

      const toolResult = JSON.stringify(
        c.model.requests.findLast((r) => r.at(-1)?.type === "function_call_output")?.at(-1),
      )

      expect(guarded.outcome === "succeeded" && guarded.reply === "CX-GUARD-DONE", `guard: ${shown(c, id)}`)
      expect(
        !(await fs.exists(c.ran)) && /vibest\.sock/.test(toolResult),
        `the refused command ran or the refusal was not the tool's result: ${toolResult}`,
      )

      await w.ok(["stop", id], { cwd: c.repo, timeoutMs: 60_000 })
      await c.send(id, "cx-resume")
      await wait("the resumed execution", 3, 180_000)
      const resumed = c.executions(id)[2]!
      expect(resumed.outcome === "succeeded" && resumed.reply === "CX-REMEMBERS", `resume: ${shown(c, id)}`)
      expect(c.harnessSessionId(id) === harnessSession, "the resumed session has another Codex session id")

      await c.send(id, "cx-hold")
      await until(
        "the held request",
        () => c.model.requests.some((r) => userTexts(r).at(-1)?.includes("cx-hold")),
        60_000,
      )
      await w.ok(["interrupt", id], { cwd: c.repo, timeoutMs: 60_000 })
      await wait("the interrupted execution", 4)
      expect(c.executions(id)[3]!.outcome === "interrupted", `interrupt: ${shown(c, id)}`)

      await c.send(id, "cx-fail")
      await wait("the failed execution", 5, 180_000)
      const failed = c.executions(id)[4]!
      expect(
        failed.outcome === "lost" && /no execution-end hook/.test(failed.failure ?? ""),
        `failure: ${shown(c, id)}`,
      )

      await c.send(id, "cx-after")
      await wait("the execution after the failure", 6)
      const after = c.executions(id)[5]!
      expect(after.outcome === "succeeded" && after.reply === "CX-AFTER", `after the failure: ${shown(c, id)}`)
    } finally {
      await c.close(ids)
    }
  },
}

const listed: Check = {
  id: "H24",
  title: "codex is listed with its version and models from codex debug models, without a model turn",
  run: async (w) => {
    if (!Bun.which("codex", { PATH: w.env().PATH ?? "" })) throw new Skip("codex is not on PATH")
    await w.ok(["server", "start"])

    const entry = (await w.json<{ data: Array<HarnessInfo> }>(["harness", "ls"], { timeoutMs: 120_000 })).data.find(
      (h) => h.harnessId === "codex",
    )

    expect(entry?.binary === "codex" && usable(entry) && !!entry.version, `harness ls: ${JSON.stringify(entry)}`)

    const models = (await w.json<{ data: Array<HarnessModel> }>(["harness", "models", "codex"], { timeoutMs: 120_000 }))
      .data

    expect(models.length > 0, `codex models: ${JSON.stringify(models).slice(0, 400)}`)
  },
}

const checks: ReadonlyArray<Check> = [listed, fullIntegration]

export default checks
