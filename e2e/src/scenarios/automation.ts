import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { expect, until } from "../world.ts"
import { piProject } from "./exits.ts"
import { decisionCall, decisionServer, localProvider, start, UNREACHABLE, writeConfig, saveKey } from "./providers.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "AUTO8",
    title: "an automation code gate asks a decision model through tools.vibest.experimental_generate_decisions",
    run: async (w) => {
      const decisions = decisionServer()

      try {
        await writeConfig(w, {
          providers: localProvider(decisions.url),
          codemode: { vibest: ["experimental.generate.decisions"] },
        })

        await start(w, UNREACHABLE)
        await saveKey(w, "local")

        const gate = path.join(w.root, "gate.js")

        await fs.writeFile(
          gate,
          `const r = await ${decisionCall}; return { state: { probability: r.data.answers[0].probability } }`,
        )

        await w.entry()

        const created = JSON.parse(
          await w.okViaEntry(["automation", "create", "decision-gate", "--at", "in 1 hour", "--code-file", gate]),
        ) as { id: string }

        await w.ok(["automation", "run-now", created.id])

        const got = JSON.parse(await w.ok(["automation", "get", created.id])) as {
          state?: { probability?: number }
          lastOutput?: string
        }

        expect(got.state?.probability === 0.875, `automation after run-now: ${JSON.stringify(got)}`)
        expect(decisions.seen.length === 1, `decision calls: ${decisions.seen.length}`)
      } finally {
        decisions.stop()
      }
    },
  },
  {
    id: "AUTO11",
    title:
      "an automation that runs an agent while no slot is free leaves one session waiting for a slot, still one after vibestd restarts; a refused run pauses the automation with the reason",
    run: async (w) => {
      const p = await piProject(w, "auto9")
      const opts = { cwd: p.repo, env: p.env }

      type Row = { id: string; agent: string; state: string }

      type Got = { status: string; runCount: number; lastOutput?: string }

      const others = async (entry: string) =>
        (await w.json<{ sessions: Array<Row> }>(["ls"], opts)).sessions.filter((s) => s.id !== entry)

      try {
        await fs.writeFile(path.join(w.vibestHome, "vibest.json"), JSON.stringify({ concurrency: [{ max: 1 }] }))
        await until(
          "vibest doctor to report the limit",
          async () =>
            (await w.vibest(["doctor"], opts)).stdout.includes("at most 1 live harness processes on this machine"),
          30_000,
        )
        const entry = (await w.entryOf(p.repo))!

        const create = async (name: string, agent: string) =>
          (
            JSON.parse(
              await w.okViaEntry(
                ["automation", "create", name, "--at", "in 1 hour", "--prompt", "auto9 task", "--agent", agent],
                opts,
              ),
            ) as { id: string }
          ).id

        const queued = await create("auto9-run", "general")
        await w.ok(["automation", "run-now", queued], opts)

        const waiting = await others(entry)
        expect(
          waiting.length === 1 && waiting[0]!.state === "waiting for a slot",
          `sessions after the run: ${JSON.stringify(waiting)}`,
        )
        const got = await w.json<Got>(["automation", "get", queued], opts)
        expect(
          got.runCount === 1 && (got.lastOutput ?? "").includes(waiting[0]!.id),
          `automation after the run: ${JSON.stringify(got)}`,
        )

        await w.stopServer()
        await w.ok(["server", "start"], opts)
        await until("vibestd to list sessions after the restart", async () => (await others(entry)).length > 0, 30_000)
        await Bun.sleep(3_000)
        const after = await others(entry)
        expect(
          after.length === 1 && after[0]!.id === waiting[0]!.id && after[0]!.state === "waiting for a slot",
          `sessions after the restart: ${JSON.stringify(after)}`,
        )
        expect(
          (await w.json<Got>(["automation", "get", queued], opts)).runCount === 1,
          "the automation ran again after the restart",
        )

        const refused = await create("auto9-refused", "no-such-agent")
        await w.vibest(["automation", "run-now", refused], opts)
        const paused = await w.json<Got>(["automation", "get", refused], opts)
        expect(
          paused.status === "paused" && (paused.lastOutput ?? "").includes("no-such-agent"),
          `the refused automation: ${JSON.stringify(paused)}`,
        )
        expect((await others(entry)).length === 1, "the refused run left a session")
      } finally {
        await p.close()
      }
    },
  },
]

export default checks
