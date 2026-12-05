import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { entryModel, fakeResponses, piDir } from "../fake-model.ts"
import { compiled, expect, herdr, row, rows, SESSIONS, Skip, until, type World } from "../world.ts"
import { hcKey } from "./cursor.ts"
import { isolatedCore } from "./hc.ts"
import { dropHerdrSession, project } from "./inbox.ts"
import { entryInRex, rexServer } from "./rex.ts"

type Runtime = "hc" | "rex" | "herdr"

type Listed = { harness: string; available: boolean; error: string | null; version?: string; minVersion?: string }

const requireCodex = (w: World, ...bins: ReadonlyArray<string>) => {
  for (const bin of ["codex", ...bins])
    if (!Bun.which(bin, { PATH: w.env().PATH! })) throw new Skip(`${bin} not on PATH`)
}

const slow = "CODEX-SLOW"

const codexModel = () =>
  fakeResponses(
    (users, signal) =>
      new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve("ok"), users.at(-1)?.includes(slow) ? 120_000 : 8_000)
        signal.addEventListener("abort", () => {
          clearTimeout(timer)
          resolve("ok")
        })
      }),
  )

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
      "[features]",
      "shell_snapshot = false",
      "",
    ].join("\n"),
  )

const runtimeIdOf = (w: World, id: string) =>
  (
    JSON.parse(row<{ r: string }>(w, `SELECT runtime AS r FROM ${SESSIONS} s WHERE id = ?`, id)?.r ?? "{}") as {
      id?: string
    }
  ).id ?? ""

const hcPlace = async (w: World, name: string, repo: string) => {
  requireCodex(w, "hc")
  await w.stopServer()
  const core = await isolatedCore(w, w.config.pi, name)
  w.ownRuntimes.add("hc")
  await w.entry({ cwd: repo, runtime: "hc", extra: ["--runtime", "hc"], hc: { run: core.hc }, name: `${name}-entry` })
  const terminalOf = (id: string) => runtimeIdOf(w, id).split("@")[0] ?? ""

  return {
    env: {},
    runFlags: ["--runtime", "hc"],
    closePane: (id: string) => core.hc("kill", terminalOf(id)).then(() => undefined),
    typeDraft: (id: string, text: string) =>
      core.hc("keys", terminalOf(id), ...[...text].map(hcKey)).then(() => undefined),
    stop: () => core.stop().then(() => undefined),
  }
}

const rexPlace = async (w: World, name: string, repo: string) => {
  requireCodex(w, "pi")
  const entry = entryModel()
  const rex = await rexServer(w, { PI_CODING_AGENT_DIR: await piDir(w, `${name}-pi`, entry.url) })
  await w.freshServer({ env: rex.env })
  await entryInRex(w, rex, repo, [])
  const blockOf = (id: string) => runtimeIdOf(w, id).split("/") as [string, string]

  return {
    env: rex.env,
    runFlags: ["--runtime", "rex"],
    closePane: async (id: string) => {
      const [session_id, block_id] = blockOf(id)
      await rex.api("block.close", { session_id, block_id })
    },
    typeDraft: async (id: string, text: string) => {
      const [session, block] = blockOf(id)
      await rex.rex(["send", "-s", session, "-b", block], text)
    },
    stop: async () => {
      await w.stopServer()
      await rex.stop()
      entry.stop()
    },
  }
}

const herdrPlace = async (w: World, name: string, repo: string) => {
  requireCodex(w, "herdr")
  const session = `${w.herdrSession}-${name}`
  const socket = path.join(w.home, ".config", "herdr", "sessions", session, "herdr.sock")
  await w.stopServer()
  await w.entry({ cwd: repo, session })
  const paneOf = (id: string) => runtimeIdOf(w, id).split("/")[1] ?? ""

  return {
    env: {},
    runFlags: ["--runtime", "herdr", "--session", session],
    closePane: (id: string) => herdr(socket, "pane.close", { pane_id: paneOf(id) }).then(() => undefined),
    typeDraft: (id: string, text: string) =>
      herdr(socket, "pane.send_text", { pane_id: paneOf(id), text }).then(() => undefined),
    stop: () => dropHerdrSession(w, session),
  }
}

const places = { hc: hcPlace, rex: rexPlace, herdr: herdrPlace }

const codexSession = async (w: World, runtime: Runtime, evidence: string) => {
  requireCodex(w)
  const model = codexModel()
  await useFakeModel(w, model.url)
  const name = `codex-${runtime}`
  const repo = await project(w, name)
  const at = await places[runtime](w, name, repo)
  const env = at.env

  const executions = (id: string) =>
    rows<{ id: number; outcome: string | null }>(
      w,
      "SELECT id, outcome FROM execution WHERE session_id = ? ORDER BY id",
      id,
    )

  const outcomes = (id: string) => executions(id).map((e) => e.outcome ?? "open")

  const until_ = async (id: string, what: string, ok: () => boolean | Promise<boolean>, ms = 180_000) => {
    try {
      await until(what, ok, ms)
    } catch (error) {
      const screen = await w.run(repo, [compiled, "peek", id], { env })
      await w.writeEvidence(
        path.join(evidence, `codex-${runtime}-screen.txt`),
        `${what}\n${JSON.stringify(executions(id))}\n${JSON.stringify(model.seen.map((users) => users.at(-1)?.slice(-200)))}\n${screen.stdout}`,
      )
      throw error
    }
  }

  const asked = (text: string) => model.seen.filter((users) => users.at(-1)?.includes(text))

  const close = async (ids: ReadonlyArray<string>) => {
    for (const id of ids) await w.vibest(["archive", id], { cwd: repo, env, timeoutMs: 60_000 })
    await w.stopServer()
    model.stop()
    await at.stop()
  }

  const run = async (task: string) =>
    JSON.parse(await w.okViaEntry(["run", "codex", ...at.runFlags, "--", task], { cwd: repo, timeoutMs: 120_000 })) as {
      id: string
      notes?: Array<string>
    }

  const vibest = (args: ReadonlyArray<string>) => w.ok(args, { cwd: repo, env })

  return {
    model,
    run,
    vibest,
    executions,
    outcomes,
    until: until_,
    asked,
    closePane: at.closePane,
    typeDraft: at.typeDraft,
    close,
  }
}

const sessionFlow = (runtime: Runtime) => async (w: World, evidence: string) => {
  const c = await codexSession(w, runtime, evidence)
  const ids: Array<string> = []

  try {
    const ran = await c.run("Reply with CODEX-ONE")
    const { id } = ran
    ids.push(id)
    expect(
      ran.notes?.some((n) => n.includes("reply collection are not available for codex")) === true,
      `vibest run notes: ${JSON.stringify(ran.notes)}`,
    )
    await c.until(id, "the first execution completed", () => c.outcomes(id).join() === "completed")
    expect(c.asked("CODEX-ONE").length > 0, `the model was not asked the task: ${JSON.stringify(c.model.seen)}`)

    await c.typeDraft(id, "a draft left behind DRAFT-LEFT")
    await Bun.sleep(1_000)
    await c.vibest(["send", id, "--", "Reply with CODEX-TWO"])
    await c.until(id, "the typed message completed", () => c.outcomes(id).join() === "completed,completed")
    const typed = c.asked("CODEX-TWO").at(-1)?.at(-1) ?? ""
    expect(typed !== "" && !typed.includes("DRAFT-LEFT"), `the typed message: ${JSON.stringify(typed)}`)

    await c.vibest(["send", id, "--", `Reply with ${slow}`])
    await c.until(id, "the slow execution opened", () => c.asked(slow).length > 0 && c.outcomes(id).at(-1) === "open")
    await Bun.sleep(1_000)
    await c.vibest(["interrupt", id])
    await c.until(id, "the slow execution interrupted", () => c.outcomes(id).at(-1) === "interrupted", 60_000)

    const conversation = row<{ c: string | null }>(
      w,
      `SELECT harness_session_id AS c FROM ${SESSIONS} s WHERE id = ?`,
      id,
    )?.c

    await w.writeEvidence(path.join(evidence, `codex-${runtime}-conversation.txt`), `${conversation ?? "(none)"}\n`)

    await c.closePane(id)
    await c.until(
      id,
      "the session exited",
      () => row<{ e: number | null }>(w, `SELECT exited_at AS e FROM ${SESSIONS} s WHERE id = ?`, id)?.e != null,
      60_000,
    )
    await c.vibest(["send", id, "--", "Reply with CODEX-AFTER-CLOSE"])

    if (conversation) {
      await c.until(id, "the resumed execution completed", () => c.outcomes(id).at(-1) === "completed")
      const after = c.asked("CODEX-AFTER-CLOSE").at(-1) ?? []
      expect(
        after.some((text) => text.includes("CODEX-ONE")),
        `the resumed codex lost its conversation: ${JSON.stringify(after)}`,
      )
    } else {
      const status = () =>
        rows<{ s: string }>(
          w,
          "SELECT status AS s FROM inbox WHERE recipient_session_id = ? ORDER BY id DESC LIMIT 1",
          id,
        )[0]?.s

      const notices = () =>
        rows<{ c: string }>(
          w,
          "SELECT content AS c FROM inbox WHERE about_session_id = ? AND sender_type = 'vibest'",
          id,
        ).map((r) => r.c)

      await c.until(id, "the send after the pane closed refused", () => status() === "failed", 60_000)
      expect(
        notices().some((n) => n.includes("exited before the runtime reported its session id")),
        JSON.stringify(notices()),
      )
      expect(c.asked("CODEX-AFTER-CLOSE").length === 0, "a new codex took the message")
    }
  } finally {
    await c.close(ids)
  }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "H19",
    covers: ["H15"],
    title:
      "codex: listed and available with its version at or above the declared minimum 0.163.0, and its models come from codex debug models without a model turn",
    run: async (w) => {
      requireCodex(w)
      const listed = await w.json<Array<Listed>>(["harness", "ls"], { timeoutMs: 120_000 })
      const found = listed.find((h) => h.harness === "codex")
      expect(
        found?.available === true && found.minVersion === "0.163.0" && found.version !== undefined,
        `harness ls: ${JSON.stringify(found)}`,
      )

      const models = await w.json<{ models: Array<{ harness: string; model: string }> }>(
        ["harness", "models", "codex"],
        {
          timeoutMs: 120_000,
        },
      )

      expect(models.models.length > 0 && models.models.every((m) => m.harness === "codex"), JSON.stringify(models))
    },
  },
  {
    id: "H20",
    covers: ["H18"],
    title:
      "codex on herdr-core (its OSC 7501 state): vibest run codex completes on the runtime's state and says reply collection is not available; a send while idle is typed after the draft in its input is cleared and completes; vibest interrupt interrupts; after its terminal closes a send resumes the conversation when the runtime reported its id, else is refused naming the reason",
    run: sessionFlow("hc"),
  },
  {
    id: "H20-rex",
    covers: ["H18"],
    title: "codex on Rex (its OSC 7501 state): the same flow as H20",
    run: sessionFlow("rex"),
  },
  {
    id: "H20-herdr",
    covers: ["H18"],
    title: "codex on herdr (its screen detection): the same flow as H20",
    run: sessionFlow("herdr"),
  },
]

export default checks
