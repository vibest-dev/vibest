import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { entryRunMessage, nextEntryRun } from "../fake-model.ts"
import { decisionCall, decisionServer, localProvider, writeConfig, saveKey } from "../fixtures/decision-provider.ts"
import { expect, row, until } from "../world.ts"
import { piProject } from "./exits.ts"
import { project as newRepository } from "./inbox.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "AUTO13",
    title: "an automation's target in another project is refused at create and no automation is recorded",
    run: async (w) => {
      await w.entry()
      const other = await newRepository(w, "auto13-other")
      await w.entry({ cwd: other })
      const foreign = (await w.entryOf(other))!

      const refused = await w.viaEntry([
        "automation",
        "create",
        "cross-project",
        "--every",
        "1 hour",
        "--prompt",
        "hello",
        "--to",
        foreign,
      ])

      expect(
        refused.code !== 0 && refused.stdout.includes(`${foreign} belongs to another project`),
        `create with a target in another project: ${refused.code} ${refused.stdout}`,
      )

      const listed = (JSON.parse(await w.ok(["automation", "ls"])) as { data: ReadonlyArray<{ name: string }> }).data

      expect(
        !listed.some((row) => row.name === "cross-project"),
        `automations after the refusal: ${JSON.stringify(listed)}`,
      )
    },
  },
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

        await w.ok(["server", "start"])
        await saveKey(w, "local")

        const gate = path.join(w.root, "gate.js")

        await fs.writeFile(
          gate,
          `const r = await ${decisionCall}; return { state: { probability: r.answers[0].probability } }`,
        )

        await w.entry()

        const created = JSON.parse(
          await w.okViaEntry(["automation", "create", "decision-gate", "--at", "in 1 hour", "--code-file", gate]),
        ) as { automationId: string }

        await w.ok(["automation", "run-now", created.automationId])

        const got = JSON.parse(await w.ok(["automation", "get", created.automationId])) as {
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
      await w.ok(["project", "add"])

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
      ) as { automationId: string }

      await writeConfig(w, { codemode: { vibest: ["project.current"] } })
      await w.stopServer()
      await w.ok(["server", "start"])

      const read = async () =>
        JSON.parse(await w.ok(["automation", "get", created.automationId])) as { status?: string; lastOutput?: string }

      await until("the automation to pause after the restart", async () => (await read()).status === "paused")
      const got = await read()

      expect(
        got.lastOutput?.includes("tools.vibest.session_list does not exist") === true,
        `paused automation: ${JSON.stringify(got)}`,
      )

      const listed = (
        JSON.parse(await w.ok(["automation", "ls", "--status", "paused"])) as {
          data: ReadonlyArray<{ automationId: string }>
        }
      ).data

      expect(
        listed.some((row) => row.automationId === created.automationId),
        `paused automations: ${JSON.stringify(listed)}`,
      )

      const attention = await w.ok(["attention", "ls"])

      expect(
        attention.includes(created.automationId) && attention.includes("vibest automation update"),
        `attention after pausing an automation no session created: ${attention}`,
      )

      const resumed = await w.vibest(["automation", "resume", created.automationId])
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
      ) as { automationId: string }

      await w.ok(["automation", "run-now", created.automationId])

      const paused = JSON.parse(await w.ok(["automation", "get", created.automationId])) as { status?: string }

      expect(paused.status === "paused", `automation after a failing run: ${JSON.stringify(paused)}`)

      const notice = () =>
        row<{ content: string }>(
          w,
          "SELECT content FROM inbox WHERE recipient_session_id = ? AND sender_type = 'vibest' AND content LIKE ?",
          entry,
          `%${created.automationId}%`,
        )

      await until("the creating session to receive the paused notice", () => notice() !== undefined)
      const text = notice()!.content

      expect(
        text.includes(`vibest automation update ${created.automationId}`) && text.includes("vibest mcp types"),
        `paused notice: ${text}`,
      )

      const updated = JSON.parse(await w.ok(["automation", "update", created.automationId, "--code-file", fixed])) as {
        status?: string
        failures?: number
      }

      expect(updated.status === "active", `automation after update: ${JSON.stringify(updated)}`)

      await w.ok(["automation", "run-now", created.automationId])

      const ran = JSON.parse(await w.ok(["automation", "get", created.automationId])) as {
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
      ) as { automationId: string }

      const read = async () =>
        JSON.parse(await w.ok(["automation", "get", retried.automationId])) as { failures?: number; runCount?: number }

      await until("the automation to fail once and back off", async () => (await read()).failures === 1)
      await w.ok(["automation", "update", retried.automationId, "--code-file", fixed])
      await until("the updated automation to run on its schedule", async () => ((await read()).runCount ?? 0) >= 1)

      const hourly = JSON.parse(
        await w.ok(["automation", "create", "hourly", "--every", "1 hour", "--code-file", fixed]),
      ) as { automationId: string }

      const rescheduled = JSON.parse(
        await w.ok(["automation", "update", hourly.automationId, "--every", "1 second"]),
      ) as {
        automationId?: string
        trigger?: { every?: string }
      }

      expect(
        rescheduled.automationId === hourly.automationId && rescheduled.trigger?.every === "1 second",
        `automation after a new trigger: ${JSON.stringify(rescheduled)}`,
      )

      await until("the automation to fire on its new interval", async () => {
        const got = JSON.parse(await w.ok(["automation", "get", hourly.automationId])) as { runCount?: number }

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

      type Row = { sessionId: string; agent: string; state: string }

      type Got = { status: string; runCount: number; lastOutput?: string }

      const others = async (entry: string) =>
        (await w.json<{ data: Array<Row> }>(["ls"], opts)).data.filter((s) => s.sessionId !== entry)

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
                ["automation", "create", name, "--at", "in 1 hour", "--prompt", "auto9 task", "--to-agent", agent],
                opts,
              ),
            ) as { automationId: string }
          ).automationId

        const queued = await create("auto9-run", "general")
        await w.ok(["automation", "run-now", queued], opts)

        const waiting = await others(entry)
        expect(
          waiting.length === 1 && waiting[0]!.state === "waiting for a slot",
          `sessions after the run: ${JSON.stringify(waiting)}`,
        )
        const got = await w.json<Got>(["automation", "get", queued], opts)
        expect(
          got.runCount === 1 && (got.lastOutput ?? "").includes(waiting[0]!.sessionId),
          `automation after the run: ${JSON.stringify(got)}`,
        )

        await w.stopServer()
        await w.ok(["server", "start"], opts)
        await until("vibestd to list sessions after the restart", async () => (await others(entry)).length > 0, 30_000)
        await Bun.sleep(3_000)
        const after = await others(entry)
        expect(
          after.length === 1 &&
            after[0]!.sessionId === waiting[0]!.sessionId &&
            after[0]!.state === "waiting for a slot",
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
  {
    id: "AUTO10-target",
    title:
      "when the creating session is archived, a paused automation's target session gets the notice, an --agent target is started with it, and with no one reachable it is an attention item",
    run: async (w) => {
      const p = await piProject(w, "auto10")
      const opts = { cwd: p.repo, env: p.env }
      const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
      const broken = path.join(w.root, "auto10-broken.js")

      type Row = { automationId: string }

      try {
        p.model.release()
        await fs.writeFile(broken, "return 42")
        const entry = (await w.entryOf(p.repo))!
        const creator = await p.runSub("creator")
        const out = path.join(w.root, `creator-run-${nextEntryRun()}`)

        const create = (name: string, ...target: Array<string>) =>
          ['"$VIBEST_CLI_PATH"', "automation", "create", name, "--every", "1 hour", "--code-file", broken, ...target]
            .map((word, i) => (i === 0 ? word : quote(word)))
            .join(" ")

        const commands = [
          create("to-session", "--to", entry),
          create("to-agent", "--to-agent", "general"),
          create("to-archived", "--to", creator),
        ].join(" && ")

        const command = `{ ${commands}; } > ${quote(out)} 2>&1; echo $? > ${quote(`${out}.tmp`)} && mv ${quote(`${out}.tmp`)} ${quote(`${out}.exit`)}`

        await p.vibestSend(creator, entryRunMessage(nextEntryRun(), command))
        await until("the creating session to create the automations", () => Bun.file(`${out}.exit`).exists(), 90_000)

        const created = (await fs.readFile(out, "utf8"))
          .split("\n")
          .filter((line) => line.startsWith("{"))
          .map((line) => (JSON.parse(line) as Row).automationId)

        expect(created.length === 3, `automations created by the creating session: ${await fs.readFile(out, "utf8")}`)

        const [toSession, toAgent, toArchived] = created as [string, string, string]

        await w.ok(["archive", creator], { ...opts, timeoutMs: 60_000 })

        await fs.writeFile(path.join(w.vibestHome, "vibest.json"), JSON.stringify({ concurrency: [{ max: 1 }] }))
        await until(
          "vibest doctor to report the limit",
          async () =>
            (await w.vibest(["doctor"], opts)).stdout.includes("at most 1 live harness processes on this machine"),
          30_000,
        )

        for (const id of created) await w.ok(["automation", "run-now", id], opts)

        const inbox = (id: string) =>
          row<{ recipient: string; content: string }>(
            w,
            "SELECT recipient_session_id AS recipient, content FROM inbox WHERE content LIKE ?",
            `%automation update ${id}%`,
          )

        await until("the target session to receive the notice", () => inbox(toSession) !== undefined, 30_000)
        expect(inbox(toSession)!.recipient === entry, `notice of ${toSession}: ${JSON.stringify(inbox(toSession))}`)

        const started = async () =>
          (await w.json<{ data: Array<{ sessionId: string; title?: string }> }>(["ls"], opts)).data.filter(
            (s) => s.sessionId !== entry && s.sessionId !== creator,
          )

        await until("the target agent to be started", async () => (await started()).length === 1, 30_000)
        const agent = (await started())[0]!
        await until("the started agent's task to be the notice", () => inbox(toAgent) !== undefined, 30_000)
        expect(
          inbox(toAgent)!.recipient === agent.sessionId,
          `task of ${toAgent}: ${JSON.stringify(inbox(toAgent))}, started ${JSON.stringify(agent)}`,
        )

        const attention = await w.ok(["attention", "ls"], opts)
        expect(
          attention.includes(toArchived) && !attention.includes(toSession) && !attention.includes(toAgent),
          `attention items: ${attention}`,
        )

        for (const id of created)
          expect(
            (await w.json<{ status: string }>(["automation", "get", id], opts)).status === "paused",
            `${id} is not paused`,
          )

        const told = () =>
          row<{ n: number }>(w, "SELECT count(*) AS n FROM inbox WHERE content LIKE '%vibest automation update aut_%'")!
            .n

        const before = {
          told: told(),
          sessions: (await started()).length,
          attention: await w.ok(["attention", "ls"], opts),
        }

        for (const id of created) await w.ok(["automation", "run-now", id], opts)

        const after = {
          told: told(),
          sessions: (await started()).length,
          attention: await w.ok(["attention", "ls"], opts),
        }

        expect(
          JSON.stringify(after) === JSON.stringify(before),
          `a run of an already paused automation told someone again: ${JSON.stringify({ before, after })}`,
        )
      } finally {
        await p.close()
      }
    },
  },
]

export default checks
