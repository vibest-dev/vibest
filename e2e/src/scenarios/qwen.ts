import path from "node:path"

import type { Check } from "../check.ts"
import { entryModel, piDir, reply, sseHeaders, text, type Message } from "../fake-model.ts"
import { expect, row, runtimeOf, SESSIONS, Skip, until, type World } from "../world.ts"
import { hcKey } from "./cursor.ts"
import { addressOf, isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"
import { latest } from "./integration.ts"
import { entryInRex, rexServer } from "./rex.ts"

const WORD = "COBALT-PINE"

const PONG = (n: number) => `Reply with exactly: PONG-QWEN-${n}. Remember the word ${WORD}.`

const ASK_WORD = "What word did I ask you to remember? Reply with exactly: WORD-<the word>."

const HOLD = "QWEN-HOLD: think until you are interrupted."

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

type Draft = (id: string, text: string) => Promise<void>

const running = (w: World, id: string) =>
  row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome IS NULL", id)?.n === 1

const sessionFlow = async (
  w: World,
  evidence: string,
  model: ReturnType<typeof qwenModel>,
  repo: string,
  extra: ReadonlyArray<string>,
  typeDraft: Draft,
) => {
  const printed = await w.okViaEntry(["run", "qwen", ...extra, "--", PONG(1)], { cwd: repo, timeoutMs: 120_000 })
  const { id, notes = [] } = JSON.parse(printed) as { id: string; notes?: Array<string> }

  expect(
    notes.some((n) => n.includes("not available") && n.includes(`vibest peek ${id}`)),
    `vibest run printed no ceiling note: ${printed}`,
  )
  await shown(w, id, repo, evidence, "the first execution completed", () => completed(w, id) === 1)
  expect(conversation(w, id) !== "", "no qwen session id recorded")
  const first = await w.ok(["peek", id], { cwd: repo })
  expect(first.includes("PONG-QWEN-1"), `qwen's screen: ${first.slice(-800)}`)
  const result = await latest(w, id, repo)
  expect(result?.status === "completed" && result.message === "", `vibest result: ${JSON.stringify(result)}`)

  await typeDraft(id, "a draft the user left H19-DRAFT")
  await Bun.sleep(1_000)
  await w.ok(["send", id, "--", PONG(2)], { cwd: repo })
  await shown(w, id, repo, evidence, "the sent execution completed", () => completed(w, id) === 2)
  const typed = model.prompts.find((p) => p.includes("PONG-QWEN-2")) ?? ""
  expect(!typed.includes("H19-DRAFT"), `the draft was not cleared: ${typed}`)

  await w.ok(["send", id, "--", HOLD], { cwd: repo })
  await until("qwen asked the model to hold", () => model.prompts.some((p) => p.includes(HOLD)), 60_000)
  await until("the held execution is open", () => running(w, id), 60_000)
  await Bun.sleep(2_000)
  await w.ok(["interrupt", id], { cwd: repo })
  await shown(w, id, repo, evidence, "the held execution interrupted", () => outcome(w, id) === "interrupted")

  const before = conversation(w, id)
  await w.ok(["stop", id], { cwd: repo })
  await until("the session exited", () => exited(w, id), 60_000)
  await w.ok(["send", id, "--", ASK_WORD], { cwd: repo })
  await shown(w, id, repo, evidence, "the resumed execution completed", () => completed(w, id) === 3)
  expect(conversation(w, id) === before, `the qwen session changed: ${before} -> ${conversation(w, id)}`)
  const resumed = await w.ok(["peek", id], { cwd: repo })
  expect(resumed.includes(`WORD-${WORD}`), `the resumed qwen lost the word: ${resumed.slice(-800)}`)
}

const FLOW =
  "vibest run qwen notes the ceiling and its execution completes with no reply when qwen is idle again; a send while idle clears a draft, is typed and completes; vibest interrupt ends a working execution interrupted; after vibest stop a send resumes the same qwen session"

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
    title: `qwen (real, fake model) on herdr-core, which reads its OSC 7501 reports: ${FLOW}`,
    run: async (w, evidence) => {
      needQwen(w)
      const model = qwenModel()
      const name = "qwen-hc"
      const repo = await project(w, name)
      const core = await isolatedCore(w, w.config.pi, name, model.env(path.join(w.root, name)))
      w.ownRuntimes.add("hc")

      try {
        await w.stopServer()
        await w.ok(["server", "start"], { cwd: repo, env: model.env(path.join(w.root, name)) })
        await w.entry({
          cwd: repo,
          runtime: "hc",
          extra: ["--runtime", "hc"],
          hc: { run: core.hc },
          name: `${name}-entry`,
        })
        await sessionFlow(w, evidence, model, repo, ["--runtime", "hc"], async (id, text) => {
          await core.hc("keys", addressOf(runtimeOf(w, id).id ?? ""), ...[...text].map(hcKey))
        })
      } finally {
        await w.stopServer()
        await core.stop()
        model.stop()
      }
    },
  },
  {
    id: "H19-rex",
    covers: ["H18"],
    title: `qwen (real, fake model) on Rex, which reads its OSC 7501 reports: ${FLOW}`,
    run: async (w, evidence) => {
      needQwen(w)
      const model = qwenModel()
      const entry = entryModel()
      const name = "qwen-rex"

      const rex = await rexServer(w, {
        ...model.env(path.join(w.root, name)),
        PI_CODING_AGENT_DIR: await piDir(w, `pi-${name}`, entry.url),
      })

      try {
        await w.freshServer({ env: rex.env })
        const repo = await project(w, name)
        await entryInRex(w, rex, repo, [])
        await sessionFlow(w, evidence, model, repo, ["--runtime", "rex"], async (id, text) => {
          const [session, block] = (runtimeOf(w, id).id ?? "").split("/")

          await rex.rex(["send", "-s", session!, "-b", block!], text)
        })
      } finally {
        await w.stopServer()
        await rex.stop()
        model.stop()
        entry.stop()
      }
    },
  },
]

export default checks
