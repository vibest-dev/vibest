import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { expect, row, until } from "../world.ts"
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
    id: "AUTO9",
    title:
      "a script that does not fit the current CodeMode API is refused at create, and a saved one pauses when vibestd restarts",
    run: async (w) => {
      await w.ok(["server", "start"])

      const missing = path.join(w.root, "missing.js")
      await fs.writeFile(missing, "return await tools.vibest.no_such_tool({})")
      const refused = await w.vibest(["automation", "create", "missing", "--every", "1 hour", "--code-file", missing])

      expect(
        refused.code !== 0 && `${refused.stdout}${refused.stderr}`.includes("tools.vibest.no_such_tool does not exist"),
        `create with a tool that does not exist: ${refused.code} ${refused.stdout}${refused.stderr}`,
      )

      const sessions = path.join(w.root, "sessions.js")
      await fs.writeFile(
        sessions,
        "const listed = await tools.vibest.session_list()\nreturn { state: { listed: true } }",
      )

      const created = JSON.parse(
        await w.ok(["automation", "create", "sessions", "--every", "1 hour", "--code-file", sessions]),
      ) as { id: string }

      await writeConfig(w, { codemode: { vibest: ["project.info"] } })
      await w.stopServer()
      await w.ok(["server", "start"])

      const read = async () =>
        JSON.parse(await w.ok(["automation", "get", created.id])) as { status?: string; lastOutput?: string }

      await until("the automation to pause after the restart", async () => (await read()).status === "paused")
      const got = await read()

      expect(
        got.lastOutput?.includes("tools.vibest.session_list does not exist") === true,
        `paused automation: ${JSON.stringify(got)}`,
      )

      const listed = JSON.parse(await w.ok(["automation", "ls", "--status", "paused"])) as ReadonlyArray<{ id: string }>
      expect(
        listed.some((row) => row.id === created.id),
        `paused automations: ${JSON.stringify(listed)}`,
      )

      const attention = await w.ok(["attention", "ls"])

      expect(
        attention.includes(created.id) && attention.includes("vibest automation update"),
        `attention after pausing an automation no session created: ${attention}`,
      )

      const resumed = await w.vibest(["automation", "resume", created.id])
      expect(
        resumed.code !== 0 && `${resumed.stdout}${resumed.stderr}`.includes("tools.vibest.session_list does not exist"),
        `resume of a script that still does not fit: ${resumed.code} ${resumed.stdout}${resumed.stderr}`,
      )
    },
  },
  {
    id: "AUTO10",
    title:
      "a script that fails at run is paused, its creating session is told how to repair it, and automation update resumes it",
    run: async (w) => {
      await w.entry()
      const entry = (await w.entryOf(w.repository))!
      const broken = path.join(w.root, "broken.js")
      const fixed = path.join(w.root, "fixed.js")

      await fs.writeFile(broken, "return 42")
      await fs.writeFile(fixed, "return { state: { repaired: true } }")

      const created = JSON.parse(
        await w.okViaEntry(["automation", "create", "repairable", "--every", "1 hour", "--code-file", broken]),
      ) as { id: string }

      await w.ok(["automation", "run-now", created.id])

      const paused = JSON.parse(await w.ok(["automation", "get", created.id])) as { status?: string }

      expect(paused.status === "paused", `automation after a failing run: ${JSON.stringify(paused)}`)

      const notice = () =>
        row<{ content: string }>(
          w,
          "SELECT content FROM inbox WHERE recipient_session_id = ? AND sender_type = 'vibest' AND content LIKE ?",
          entry,
          `%${created.id}%`,
        )

      await until("the creating session to receive the paused notice", () => notice() !== undefined)
      const text = notice()!.content

      expect(
        text.includes(`vibest automation update ${created.id}`) && text.includes("vibest mcp ls --types"),
        `paused notice: ${text}`,
      )

      const updated = JSON.parse(await w.ok(["automation", "update", created.id, "--code-file", fixed])) as {
        status?: string
        failures?: number
      }

      expect(updated.status === "active", `automation after update: ${JSON.stringify(updated)}`)

      await w.ok(["automation", "run-now", created.id])

      const ran = JSON.parse(await w.ok(["automation", "get", created.id])) as {
        status?: string
        lastOutcome?: string
        state?: { repaired?: boolean }
      }

      expect(
        ran.status === "active" && ran.lastOutcome === "fired" && ran.state?.repaired === true,
        `automation after the repaired run: ${JSON.stringify(ran)}`,
      )

      const failing = path.join(w.root, "failing.js")

      await fs.writeFile(failing, 'throw new Error("not yet")')

      const retried = JSON.parse(
        await w.ok(["automation", "create", "retried", "--every", "1 second", "--code-file", failing]),
      ) as { id: string }

      const read = async () =>
        JSON.parse(await w.ok(["automation", "get", retried.id])) as { failures?: number; runCount?: number }

      await until("the automation to fail once and back off", async () => (await read()).failures === 1)
      await w.ok(["automation", "update", retried.id, "--code-file", fixed])
      await until("the updated automation to run on its schedule", async () => ((await read()).runCount ?? 0) >= 1)

      const hourly = JSON.parse(
        await w.ok(["automation", "create", "hourly", "--every", "1 hour", "--code-file", fixed]),
      ) as { id: string }

      const rescheduled = JSON.parse(await w.ok(["automation", "update", hourly.id, "--every", "1 second"])) as {
        id?: string
        trigger?: { every?: string }
      }

      expect(
        rescheduled.id === hourly.id && rescheduled.trigger?.every === "1 second",
        `automation after a new trigger: ${JSON.stringify(rescheduled)}`,
      )

      await until("the automation to fire on its new interval", async () => {
        const got = JSON.parse(await w.ok(["automation", "get", hourly.id])) as { runCount?: number }

        return (got.runCount ?? 0) >= 1
      })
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
