import path from "node:path"

import type { Check } from "../check.ts"
import { reply, sseHeaders, text, type Message } from "../fake-model.ts"
import { expect, herdr, row, SESSIONS, Skip, until, type World } from "../world.ts"
import { isolatedCore } from "./hc.ts"
import { dropHerdrSession, project } from "./inbox.ts"
import { latest } from "./integration.ts"

const WORD = "COBALT-PINE"

const PONG = (n: number) => `Reply with exactly: PONG-QWEN-${n}. Remember the word ${WORD}.`

const ASK_WORD = "What word did I ask you to remember? Reply with exactly: WORD-<the word>."

const HOLD = "QWEN-HOLD: think until you are interrupted."

const SEEN_WORKING_MS = 6_000

const userText = (messages: ReadonlyArray<Message>) => text(messages.findLast((m) => m.role === "user"))

const qwenModel = () => {
  const prompts: Array<string> = []

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
      const last = userText(messages)
      prompts.push(last)
      const asked = /PONG-QWEN-\d+/.exec(last)?.[0]

      if (last.includes(HOLD) && !last.includes(ASK_WORD))
        return new Response(new ReadableStream({ start: () => {} }), { headers: sseHeaders })

      if (asked !== undefined || last.includes(ASK_WORD)) await Bun.sleep(SEEN_WORKING_MS)

      if (last.includes(ASK_WORD) && !last.includes(WORD))
        return new Response(reply(JSON.stringify(messages).includes(WORD) ? `WORD-${WORD}` : "WORD-UNKNOWN"), {
          headers: sseHeaders,
        })

      return new Response(reply(asked ?? "ok"), { headers: sseHeaders })
    },
  })

  return {
    prompts,
    env: (home: string) => ({
      QWEN_HOME: home,
      OPENAI_BASE_URL: `http://127.0.0.1:${server.port}/v1`,
      OPENAI_API_KEY: "e2e-fake",
      OPENAI_MODEL: "e2e-qwen-model",
    }),
    stop: () => server.stop(true),
  }
}

const needQwen = (w: World) => {
  if (!Bun.which("qwen", { PATH: w.env().PATH! })) throw new Skip("qwen not on PATH")
}

const completed = (w: World, id: string) =>
  row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'completed'", id)?.n ??
  0

const outcome = (w: World, id: string) =>
  row<{ o: string | null }>(w, "SELECT outcome AS o FROM execution WHERE session_id = ? ORDER BY id DESC LIMIT 1", id)
    ?.o

const conversation = (w: World, id: string) =>
  row<{ c: string | null }>(w, `SELECT harness_session_id AS c FROM ${SESSIONS} s WHERE id = ?`, id)?.c ?? ""

const exited = (w: World, id: string) =>
  row<{ e: number | null }>(w, `SELECT exited_at AS e FROM ${SESSIONS} s WHERE id = ?`, id)?.e != null

const shown = async (w: World, id: string, cwd: string, evidence: string, what: string, ok: () => boolean) => {
  try {
    await until(what, ok, 120_000)
  } catch (error) {
    const screen = await w.vibest(["peek", id], { cwd })
    await w.writeEvidence(path.join(evidence, "qwen-screen.txt"), `${what}\n${screen.stdout}`)
    throw error
  }
}

const runQwen = async (w: World, cwd: string, extra: ReadonlyArray<string>) => {
  const printed = await w.okViaEntry(["run", "qwen", ...extra, "--", PONG(1)], { cwd, timeoutMs: 120_000 })
  const run = JSON.parse(printed) as { id: string; notes?: Array<string> }

  expect(
    (run.notes ?? []).some((n) => n.includes("not available") && n.includes(`vibest peek ${run.id}`)),
    `vibest run printed no ceiling note: ${printed}`,
  )

  return run.id
}

const checks: ReadonlyArray<Check> = [
  {
    id: "H19-models",
    covers: ["H2", "H15"],
    title:
      "qwen (real, fake model): harness ls lists qwen available with its installed version and minimum 0.26.9, and harness models lists the one model qwen is configured with, read without a model turn",
    run: async (w) => {
      needQwen(w)
      const model = qwenModel()

      try {
        const env = model.env(path.join(w.root, "qwen-models"))
        await w.stopServer()
        await w.ok(["server", "start"], { env })

        const listed = await w.json<
          Array<{ harness: string; available: boolean; version?: string; minVersion?: string }>
        >(["harness", "ls"], { env, timeoutMs: 120_000 })

        const qwen = listed.find((h) => h.harness === "qwen")
        expect(
          qwen?.available === true && /^\d+\.\d+\.\d+/.test(qwen.version ?? "") && qwen.minVersion === "0.26.9",
          `harness ls: ${JSON.stringify(qwen)}`,
        )

        const models = await w.json<{ models: Array<{ harness: string; model: string; default: boolean }> }>(
          ["harness", "models", "qwen"],
          { env, timeoutMs: 120_000 },
        )

        expect(
          models.models.length === 1 && models.models[0]!.model === "e2e-qwen-model" && models.models[0]!.default,
          `models: ${JSON.stringify(models)}`,
        )
        expect(model.prompts.length === 0, `listing the models ran a model turn: ${JSON.stringify(model.prompts)}`)
      } finally {
        await w.stopServer()
        model.stop()
      }
    },
  },
  {
    id: "H19",
    covers: ["H18"],
    title:
      "qwen (real, fake model) on herdr, which reads its screen: vibest run qwen notes the ceiling and its execution completes with no reply when qwen is idle again; a send while idle clears a draft, is typed and completes; vibest interrupt ends a working execution interrupted; after its pane closes a send resumes the same qwen session",
    run: async (w, evidence) => {
      needQwen(w)
      const model = qwenModel()
      const name = "qwen-h19"
      const session = `${w.herdrSession}-${name}`
      const socket = path.join(w.home, ".config", "herdr", "sessions", session, "herdr.sock")
      const env = model.env(path.join(w.root, "qwen-h19"))

      try {
        const repo = await project(w, name)
        await w.stopServer()
        await w.ok(["server", "start"], { cwd: repo, env })
        await w.entry({ cwd: repo, session, processEnv: env })
        const id = await runQwen(w, repo, ["--session", session])

        await shown(w, id, repo, evidence, "the first execution completed", () => completed(w, id) === 1)
        expect(conversation(w, id) !== "", "no qwen session id recorded")
        const first = await w.ok(["peek", id], { cwd: repo })
        expect(first.includes("PONG-QWEN-1"), `qwen's screen: ${first.slice(-800)}`)
        const result = await latest(w, id, repo)
        expect(result?.status === "completed" && result.message === "", `vibest result: ${JSON.stringify(result)}`)

        const pane = (
          await w.json<{ sessions: Array<{ id: string; terminal?: { target: { pane?: string } } | null }> }>(["ls"], {
            cwd: repo,
          })
        ).sessions.find((s) => s.id === id)?.terminal?.target.pane

        await herdr(socket, "pane.send_text", { pane_id: pane ?? "", text: "a draft the user left H19-DRAFT" })
        await Bun.sleep(1_000)
        await w.ok(["send", id, "--", PONG(2)], { cwd: repo })
        await shown(w, id, repo, evidence, "the sent execution completed", () => completed(w, id) === 2)
        const typed = model.prompts.find((p) => p.includes("PONG-QWEN-2")) ?? ""
        expect(!typed.includes("H19-DRAFT"), `the draft was not cleared: ${typed}`)

        await w.ok(["send", id, "--", HOLD], { cwd: repo })
        await until("qwen asked the model to hold", () => model.prompts.some((p) => p.includes(HOLD)), 60_000)
        await until(
          "the held execution is open",
          () =>
            row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome IS NULL", id)
              ?.n === 1,
          60_000,
        )
        await Bun.sleep(2_000)
        await w.ok(["interrupt", id], { cwd: repo })
        await shown(w, id, repo, evidence, "the held execution interrupted", () => outcome(w, id) === "interrupted")

        const before = conversation(w, id)
        await herdr(socket, "pane.close", { pane_id: pane ?? "" })
        await until("the session exited", () => exited(w, id), 60_000)
        await w.ok(["send", id, "--", ASK_WORD], { cwd: repo })
        await shown(w, id, repo, evidence, "the resumed execution completed", () => completed(w, id) === 3)
        expect(conversation(w, id) === before, `the qwen session changed: ${before} -> ${conversation(w, id)}`)
        const resumed = await w.ok(["peek", id], { cwd: repo })
        expect(resumed.includes(`WORD-${WORD}`), `the resumed qwen lost the word: ${resumed.slice(-800)}`)
      } finally {
        await w.stopServer()
        await dropHerdrSession(w, session)
        model.stop()
      }
    },
  },
  {
    id: "H19-hc",
    covers: ["H18"],
    title:
      "qwen (real, fake model) on herdr-core, which reads its OSC 7501 reports: vibest run qwen completes when qwen is idle again, and a send while idle is typed and completes",
    run: async (w, evidence) => {
      needQwen(w)
      const model = qwenModel()
      const name = "qwen-hc"
      const env = model.env(path.join(w.root, "qwen-hc"))
      const repo = await project(w, name)
      const core = await isolatedCore(w, w.config.pi, name, env)
      w.ownRuntimes.add("hc")

      try {
        await w.stopServer()
        await w.ok(["server", "start"], { cwd: repo, env })
        await w.entry({
          cwd: repo,
          runtime: "hc",
          extra: ["--runtime", "hc"],
          hc: { run: core.hc },
          name: `${name}-entry`,
        })
        const id = await runQwen(w, repo, ["--runtime", "hc"])
        await shown(w, id, repo, evidence, "the first execution completed", () => completed(w, id) === 1)
        await w.ok(["send", id, "--", PONG(2)], { cwd: repo })
        await shown(w, id, repo, evidence, "the sent execution completed", () => completed(w, id) === 2)
        expect((await w.ok(["peek", id], { cwd: repo })).includes("PONG-QWEN-2"), "qwen's screen after the send")
      } finally {
        await w.stopServer()
        await core.stop()
        model.stop()
      }
    },
  },
]

export default checks
