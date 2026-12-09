import fs from "node:fs"
import path from "node:path"

import type { Check } from "../check.ts"
import { recordedModel, recordedPi } from "../fake-model.ts"
import { binary, checkout, entryIdInLs, expect, needs, row, rows, SESSIONS, until, type World } from "../world.ts"
import { isolatedCore } from "./hc.ts"
import { project } from "./inbox.ts"

const completed = (w: World, id: string) =>
  row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE session_id = ? AND outcome = 'completed'", id)?.n ??
  0

const working = (w: World) => row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE outcome IS NULL")?.n ?? 0

const childrenOf = (w: World, id: string) =>
  rows<{ id: string; agent: string }>(
    w,
    `SELECT id, agent_type AS agent FROM ${SESSIONS} WHERE parent_session_id = ?`,
    id,
  )

const deliveredFrom = (w: World, sender: string, recipient: string) =>
  row<{ execution: string | null }>(
    w,
    "SELECT recipient_execution_id AS execution FROM inbox WHERE sender_session_id = ? AND recipient_session_id = ? AND recipient_execution_id IS NOT NULL",
    sender,
    recipient,
  )?.execution ?? undefined

const team = async (w: World, name: string, task: string, body: (entry: string) => Promise<void>) => {
  needs("pi", "hc")
  w.ownRuntimes.add("hc")
  await w.stopServer()
  const repo = await project(w, "app")
  const pi = fs.realpathSync(Bun.which("pi")!).replace(/\/dist\/.*$/, "")

  const model = await recordedModel(name, {
    home: [path.join(w.root, "home"), path.join(fs.realpathSync(w.root), "home")],
    root: [w.root, fs.realpathSync(w.root)],
    checkout: [checkout],
    vibest: [binary],
    pi: [pi],
  })

  await recordedPi(w.config.pi, model.url)
  const home = path.join(w.root, "home")
  fs.mkdirSync(home)
  const core = await isolatedCore(w, w.config.pi, name, { HOME: home })

  try {
    await w.startEntry({
      harness: "pi",
      runtime: "hc",
      cwd: repo,
      env: { PI_CODING_AGENT_DIR: w.config.pi },
      hc: { run: core.hc },
      name: "entry",
      timeoutMs: 90_000,
    })
    const entry = await entryIdInLs(w, repo, 90_000)
    await w.ok(["send", entry, "--", task], { cwd: repo })
    await Promise.race([body(entry), model.missed])
    await until("every execution of the team ended", () => working(w) === 0, 120_000)
    await model.finish()
  } catch (e) {
    throw new Error(`${e instanceof Error ? e.message : String(e)}\nterminals:\n${await core.screens()}`)
  } finally {
    model.stop()
    await w.stopServer()
    await core.stop()
  }
}

const checks: ReadonlyArray<Check> = [
  {
    id: "S1-team",
    tier: "agent",
    covers: ["S45"],
    title:
      "recorded team (Pi entry, Pi child, herdr-core): the entry session dispatches one agent with vibest run; the child does the task, its result is delivered into an execution of the entry session, and that execution completes",
    run: (w) =>
      team(
        w,
        "S1-team",
        "Start one Pi agent with vibest run to create the file result.txt in this repository containing the single word ORANGE. Wait for its report, then tell me in one line what it reported.",
        async (entry) => {
          await until("the entry session started a child", () => childrenOf(w, entry).length > 0, 300_000)
          const [child] = childrenOf(w, entry)
          await until("the child's execution completed", () => completed(w, child!.id) > 0, 300_000)
          await until(
            "the child's result delivered into the entry session",
            () => deliveredFrom(w, child!.id, entry) !== undefined,
            300_000,
          )
          const execution = deliveredFrom(w, child!.id, entry)!
          await until(
            "the entry execution that took the result completed",
            () =>
              row<{ n: number }>(
                w,
                "SELECT count(*) AS n FROM execution WHERE id = ? AND outcome = 'completed'",
                execution,
              )?.n === 1,
            300_000,
          )

          const directory = row<{ directory: string }>(
            w,
            `SELECT directory FROM ${SESSIONS} WHERE id = ?`,
            child!.id,
          )!.directory

          const written = fs.readFileSync(path.join(directory, "result.txt"), "utf8").trim()
          expect(written === "ORANGE", `result.txt holds ${JSON.stringify(written)}`)
        },
      ),
  },
]

export default checks
