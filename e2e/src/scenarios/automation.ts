import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { entryRunMessage, nextEntryRun } from "../fake-model.ts"
import { expect, row, until } from "../world.ts"
import { piProject } from "./exits.ts"
import { decisionCall, decisionServer, localProvider, start, UNREACHABLE, writeConfig, saveKey } from "./providers.ts"

type Target = { sessionId: string } | { agent: string }

type Trigger = { type: "at"; at: string } | { type: "every"; every: string }

type Action = { type: "code"; code: string; to?: Target } | { type: "prompt"; prompt: string; to?: Target }

const creating = (name: string, trigger: Trigger, action: Action) => [
  "api",
  "automation.create",
  "--name",
  name,
  "--data",
  JSON.stringify({ trigger, action }),
]

const codeIn = async (file: string): Promise<Action> => ({ type: "code", code: await fs.readFile(file, "utf8") })

const every = (interval: string): Trigger => ({ type: "every", every: interval })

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
          `const r = await ${decisionCall}; return { state: { probability: r.answers[0].probability } }`,
        )

        await w.entry()

        const created = JSON.parse(
          await w.okViaEntry(creating("decision-gate", { type: "at", at: "in 1 hour" }, await codeIn(gate))),
        ) as { id: string }

        await w.ok(["api", "automation.runNow", "--automation-id", created.id])

        const got = JSON.parse(await w.ok(["api", "automation.get", "--automation-id", created.id])) as {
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
      await w.ok(["api", "project.open", "--directory", w.repository])

      const missing = path.join(w.root, "missing.js")
      await fs.writeFile(missing, "return await tools.vibest.no_such_tool({})")
      const refused = await w.vibest(creating("missing", every("1 hour"), await codeIn(missing)))

      expect(
        refused.code !== 0 && `${refused.stdout}${refused.stderr}`.includes("tools.vibest.no_such_tool does not exist"),
        `create with a tool that does not exist: ${refused.code} ${refused.stdout}${refused.stderr}`,
      )

      const sessions = path.join(w.root, "sessions.js")
      await fs.writeFile(
        sessions,
        "const listed = await tools.vibest.session_list()\nreturn { state: { listed: true } }",
      )

      const created = JSON.parse(await w.ok(creating("sessions", every("1 hour"), await codeIn(sessions)))) as {
        id: string
      }

      await writeConfig(w, { codemode: { vibest: ["project.info"] } })
      await w.stopServer()
      await w.ok(["server", "start"])

      const read = async () =>
        JSON.parse(await w.ok(["api", "automation.get", "--automation-id", created.id])) as {
          status?: string
          lastOutput?: string
        }

      await until("the automation to pause after the restart", async () => (await read()).status === "paused")
      const got = await read()

      expect(
        got.lastOutput?.includes("tools.vibest.session_list does not exist") === true,
        `paused automation: ${JSON.stringify(got)}`,
      )

      const listed = (
        JSON.parse(await w.ok(["api", "automation.list", "--status", "paused"])) as {
          data: ReadonlyArray<{ id: string }>
        }
      ).data

      expect(
        listed.some((row) => row.id === created.id),
        `paused automations: ${JSON.stringify(listed)}`,
      )

      const attention = await w.ok(["api", "attention.list"])

      expect(
        attention.includes(created.id) && attention.includes("vibest api automation.update"),
        `attention after pausing an automation no session created: ${attention}`,
      )

      const resumed = await w.vibest(["api", "automation.resume", "--automation-id", created.id])
      expect(
        resumed.code !== 0 && `${resumed.stdout}${resumed.stderr}`.includes("tools.vibest.session_list does not exist"),
        `resume of a script that still does not fit: ${resumed.code} ${resumed.stdout}${resumed.stderr}`,
      )
    },
  },
  {
    id: "AUTO10",
    title:
      "a script that fails at run is paused, its creating session is told how to repair it, and vibest api automation.update resumes it",
    run: async (w) => {
      await w.entry()
      const entry = (await w.entryOf(w.repository))!
      const broken = path.join(w.root, "broken.js")
      const fixed = path.join(w.root, "fixed.js")

      await fs.writeFile(broken, "return 42")
      await fs.writeFile(fixed, "return { state: { repaired: true } }")

      const created = JSON.parse(await w.okViaEntry(creating("repairable", every("1 hour"), await codeIn(broken)))) as {
        id: string
      }

      await w.ok(["api", "automation.runNow", "--automation-id", created.id])

      const paused = JSON.parse(await w.ok(["api", "automation.get", "--automation-id", created.id])) as {
        status?: string
      }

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
        text.includes(`vibest api automation.update --automation-id ${created.id}`) &&
          text.includes("vibest api codemode.declarations"),
        `paused notice: ${text}`,
      )

      const updated = JSON.parse(
        await w.ok(["api", "automation.update", "--automation-id", created.id, "--code", `@${fixed}`]),
      ) as {
        status?: string
        failures?: number
      }

      expect(updated.status === "active", `automation after update: ${JSON.stringify(updated)}`)

      await w.ok(["api", "automation.runNow", "--automation-id", created.id])

      const ran = JSON.parse(await w.ok(["api", "automation.get", "--automation-id", created.id])) as {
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

      const retried = JSON.parse(await w.ok(creating("retried", every("1 second"), await codeIn(failing)))) as {
        id: string
      }

      const read = async () =>
        JSON.parse(await w.ok(["api", "automation.get", "--automation-id", retried.id])) as {
          failures?: number
          runCount?: number
        }

      await until("the automation to fail once and back off", async () => (await read()).failures === 1)
      await w.ok(["api", "automation.update", "--automation-id", retried.id, "--code", `@${fixed}`])
      await until("the updated automation to run on its schedule", async () => ((await read()).runCount ?? 0) >= 1)

      const hourly = JSON.parse(await w.ok(creating("hourly", every("1 hour"), await codeIn(fixed)))) as { id: string }

      const rescheduled = JSON.parse(
        await w.ok([
          "api",
          "automation.update",
          "--automation-id",
          hourly.id,
          "--data",
          JSON.stringify({ trigger: every("1 second") }),
        ]),
      ) as {
        id?: string
        trigger?: { every?: string }
      }

      expect(
        rescheduled.id === hourly.id && rescheduled.trigger?.every === "1 second",
        `automation after a new trigger: ${JSON.stringify(rescheduled)}`,
      )

      await until("the automation to fire on its new interval", async () => {
        const got = JSON.parse(await w.ok(["api", "automation.get", "--automation-id", hourly.id])) as {
          runCount?: number
        }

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

      type Row = { sessionId: string; agent: string; waiting?: boolean }

      type Got = { status: string; runCount: number; lastOutput?: string }

      const others = async (entry: string) =>
        (await w.json<{ data: Array<Row> }>(["list"], opts)).data.filter((s) => s.sessionId !== entry)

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
                creating(
                  name,
                  { type: "at", at: "in 1 hour" },
                  { type: "prompt", prompt: "auto9 task", to: { agent } },
                ),
                opts,
              ),
            ) as { id: string }
          ).id

        const queued = await create("auto9-run", "general")
        await w.ok(["api", "automation.runNow", "--automation-id", queued], opts)

        const waiting = await others(entry)
        expect(
          waiting.length === 1 && waiting[0]!.waiting === true,
          `sessions after the run: ${JSON.stringify(waiting)}`,
        )
        const got = await w.json<Got>(["api", "automation.get", "--automation-id", queued], opts)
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
          after.length === 1 && after[0]!.sessionId === waiting[0]!.sessionId && after[0]!.waiting === true,
          `sessions after the restart: ${JSON.stringify(after)}`,
        )
        expect(
          (await w.json<Got>(["api", "automation.get", "--automation-id", queued], opts)).runCount === 1,
          "the automation ran again after the restart",
        )

        const refused = await create("auto9-refused", "no-such-agent")
        await w.vibest(["api", "automation.runNow", "--automation-id", refused], opts)
        const paused = await w.json<Got>(["api", "automation.get", "--automation-id", refused], opts)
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

      type Row = { id: string }

      try {
        p.model.release()
        await fs.writeFile(broken, "return 42")
        const entry = (await w.entryOf(p.repo))!
        const creator = await p.runSub("creator")
        const out = path.join(w.root, `creator-run-${nextEntryRun()}`)

        const action = await codeIn(broken)

        const create = (name: string, to: Target) =>
          ['"$VIBEST_CLI"', ...creating(name, every("1 hour"), { ...action, to })]
            .map((word, i) => (i === 0 ? word : quote(word)))
            .join(" ")

        const commands = [
          create("to-session", { sessionId: entry }),
          create("to-agent", { agent: "general" }),
          create("to-archived", { sessionId: creator }),
        ].join(" && ")

        const command = `{ ${commands}; } > ${quote(out)} 2>&1; echo $? > ${quote(`${out}.tmp`)} && mv ${quote(`${out}.tmp`)} ${quote(`${out}.exit`)}`

        await p.vibestSend(creator, entryRunMessage(nextEntryRun(), command))
        await until("the creating session to create the automations", () => Bun.file(`${out}.exit`).exists(), 90_000)

        const created = (await fs.readFile(out, "utf8"))
          .split("\n")
          .filter((line) => line.startsWith("{"))
          .map((line) => (JSON.parse(line) as Row).id)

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

        for (const id of created) await w.ok(["api", "automation.runNow", "--automation-id", id], opts)

        const inbox = (id: string) =>
          row<{ recipient: string; content: string }>(
            w,
            "SELECT recipient_session_id AS recipient, content FROM inbox WHERE content LIKE ?",
            `%automation.update --automation-id ${id}%`,
          )

        await until("the target session to receive the notice", () => inbox(toSession) !== undefined, 30_000)
        expect(inbox(toSession)!.recipient === entry, `notice of ${toSession}: ${JSON.stringify(inbox(toSession))}`)

        const started = async () =>
          (await w.json<{ data: Array<{ sessionId: string; title?: string }> }>(["list"], opts)).data.filter(
            (s) => s.sessionId !== entry && s.sessionId !== creator,
          )

        await until("the target agent to be started", async () => (await started()).length === 1, 30_000)
        const agent = (await started())[0]!
        await until("the started agent's task to be the notice", () => inbox(toAgent) !== undefined, 30_000)
        expect(
          inbox(toAgent)!.recipient === agent.sessionId,
          `task of ${toAgent}: ${JSON.stringify(inbox(toAgent))}, started ${JSON.stringify(agent)}`,
        )

        const attention = await w.ok(["api", "attention.list"], opts)
        expect(
          attention.includes(toArchived) && !attention.includes(toSession) && !attention.includes(toAgent),
          `attention items: ${attention}`,
        )

        for (const id of created)
          expect(
            (await w.json<{ status: string }>(["api", "automation.get", "--automation-id", id], opts)).status ===
              "paused",
            `${id} is not paused`,
          )

        const told = () =>
          row<{ n: number }>(
            w,
            "SELECT count(*) AS n FROM inbox WHERE content LIKE '%vibest api automation.update --automation-id aut_%'",
          )!.n

        const before = {
          told: told(),
          sessions: (await started()).length,
          attention: await w.ok(["api", "attention.list"], opts),
        }

        for (const id of created) await w.ok(["api", "automation.runNow", "--automation-id", id], opts)

        const after = {
          told: told(),
          sessions: (await started()).length,
          attention: await w.ok(["api", "attention.list"], opts),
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
