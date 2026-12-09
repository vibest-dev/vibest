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

const atRest = (w: World, held: ReadonlySet<string>) =>
  rows<{ id: string; open: number; pending: number }>(
    w,
    `SELECT s.id,
       (SELECT count(*) FROM execution e WHERE e.session_id = s.id AND e.outcome IS NULL) AS open,
       (SELECT count(*) FROM inbox i WHERE i.recipient_session_id = s.id AND i.status IN ('pending', 'delivering')) AS pending
     FROM session s WHERE s.ended_at IS NULL`,
  ).every((s) => (s.open > 0 ? held.has(s.id) : s.pending === 0))

const childOf = async (w: World, entry: string) => {
  await until("the entry session started a child", () => childrenOf(w, entry).length > 0, 300_000)

  return childrenOf(w, entry)[0]!
}

const executionCompleted = (w: World, id: string) =>
  row<{ n: number }>(w, "SELECT count(*) AS n FROM execution WHERE id = ? AND outcome = 'completed'", id)?.n === 1

const takenAndCompleted = async (w: World, what: string, taken: () => string | undefined) => {
  await until(`${what} delivered into the entry session`, () => taken() !== undefined, 300_000)
  const execution = taken()!
  await until(`the entry execution that took ${what} completed`, () => executionCompleted(w, execution), 300_000)
}

const directoryOf = (w: World, id: string) =>
  row<{ directory: string }>(w, `SELECT directory FROM ${SESSIONS} WHERE id = ?`, id)!.directory

const team = async (
  w: World,
  name: string,
  task: string,
  body: (entry: string) => Promise<void>,
  prepare: (repo: string) => Promise<void> = async () => undefined,
) => {
  needs("pi", "hc")
  w.ownRuntimes.add("hc")
  await w.stopServer()
  const repo = await project(w, "app")
  await prepare(repo)
  const pi = fs.realpathSync(Bun.which("pi")!).replace(/\/dist\/.*$/, "")

  const model = await recordedModel(
    name,
    {
      home: [path.join(w.root, "home"), path.join(fs.realpathSync(w.root), "home")],
      root: [w.root, fs.realpathSync(w.root)],
      checkout: [checkout],
      vibest: [binary],
      pi: [pi],
      scratch: [`vibest-${process.getuid!()}`],
    },
    (held) => atRest(w, held),
  )

  await recordedPi(w.config.pi, model.url)
  const home = path.join(w.root, "home")
  fs.mkdirSync(home)
  const core = await isolatedCore(w, w.config.pi, "team", { HOME: home })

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

const CALC = `#!/bin/sh
# Prints the average of the numbers given as arguments.
total=0
for n in "$@"; do total=$((total + n)); done
echo $((total / 2))
`

const REVIEWER = `---
description: reviews code for real bugs and reports each with how to reproduce it; changes no code
---

You are a reviewer. Read the code you are asked about, find real bugs, and report each one with the input that shows it.
Change no file.
`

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
          const child = await childOf(w, entry)
          await until("the child's execution completed", () => completed(w, child.id) > 0, 300_000)
          await takenAndCompleted(w, "the child's result", () => deliveredFrom(w, child.id, entry))
          const written = fs.readFileSync(path.join(directoryOf(w, child.id), "result.txt"), "utf8").trim()
          expect(written === "ORANGE", `result.txt holds ${JSON.stringify(written)}`)
        },
      ),
  },
  {
    id: "S1-fanout",
    tier: "agent",
    covers: ["S45", "S39"],
    title:
      "recorded team (Pi entry, two Pi children, herdr-core): the entry session dispatches two agents at once; both results reach the entry session, each taken into an execution that completes, in the recorded order however they race",
    run: (w) =>
      team(
        w,
        "S1-fanout",
        "Start two Pi agents with vibest run, both at once, each to create the file result.txt in its own worktree containing the single word ORANGE. When both have reported, tell me in one line what they reported.",
        async (entry) => {
          await until("the entry session started two children", () => childrenOf(w, entry).length === 2, 300_000)

          for (const child of childrenOf(w, entry))
            await takenAndCompleted(w, `the result of ${child.id}`, () => deliveredFrom(w, child.id, entry))
        },
      ),
  },
  {
    id: "S42-team",
    tier: "agent",
    covers: ["S45", "S60"],
    title:
      "recorded team (Pi entry, Pi reviewer, herdr-core): the entry session asks a reviewer agent (defined in an agent file) to review a file; the reviewer's findings are delivered into an execution of the entry session, and that execution completes",
    run: (w) =>
      team(
        w,
        "S42-team",
        "Ask a reviewer agent (vibest run --agent reviewer) to review calc.sh in this repository for bugs. Wait for its findings, then tell me them in two lines at most.",
        async (entry) => {
          const reviewer = await childOf(w, entry)
          expect(reviewer.agent === "reviewer", `the entry session started a ${reviewer.agent} agent, not a reviewer`)
          await takenAndCompleted(w, "the reviewer's findings", () => deliveredFrom(w, reviewer.id, entry))
        },
        async (repo) => {
          fs.mkdirSync(path.join(w.vibestHome, "agents"), { recursive: true })
          fs.writeFileSync(path.join(w.vibestHome, "agents", "reviewer.md"), REVIEWER)
          fs.writeFileSync(path.join(repo, "calc.sh"), CALC)

          for (const argv of [
            ["git", "add", "calc.sh"],
            ["git", "commit", "-q", "-m", "calc"],
          ]) {
            const r = await w.run(repo, argv)
            expect(r.code === 0, `${argv.join(" ")}: ${r.stderr}`)
          }
        },
      ),
  },
  {
    id: "S22-team",
    tier: "agent",
    title:
      "recorded team (Pi entry, Pi child, herdr-core): the child's harness is killed mid-execution; the entry session takes the notice into an execution, looks at the child with vibest read, and that execution completes",
    run: (w) =>
      team(
        w,
        "S22-team",
        "Start one Pi agent with vibest run to run exactly this shell command and report its output: touch started && sleep 600. If you are told it stopped or failed, look at it with vibest read and tell me in one line what you saw.",
        async (entry) => {
          const child = await childOf(w, entry)
          await until(
            "the child ran its command",
            () => fs.existsSync(path.join(directoryOf(w, child.id), "started")),
            300_000,
          )

          const pid = row<{ pid: number | null }>(
            w,
            "SELECT pid FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1",
            child.id,
          )?.pid

          expect(pid !== null && pid !== undefined, "the child's harness pid is recorded")

          const ps = Bun.spawnSync(["ps", "-p", String(pid), "-o", "pid="])
            .stdout.toString()
            .trim()

          expect(ps === String(pid), `the child's harness ${pid} is running`)
          process.kill(pid!, "SIGTERM")
          await takenAndCompleted(
            w,
            "the notice about the child",
            () =>
              row<{ execution: string | null }>(
                w,
                "SELECT recipient_execution_id AS execution FROM inbox WHERE about_session_id = ? AND recipient_session_id = ? AND sender_type = 'vibest' AND recipient_execution_id IS NOT NULL",
                child.id,
                entry,
              )?.execution ?? undefined,
          )
        },
      ),
  },
]

export default checks
