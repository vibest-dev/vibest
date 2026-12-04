import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { expect, until } from "../world.ts"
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

      const resumed = await w.vibest(["automation", "resume", created.id])
      expect(
        resumed.code !== 0 && `${resumed.stdout}${resumed.stderr}`.includes("tools.vibest.session_list does not exist"),
        `resume of a script that still does not fit: ${resumed.code} ${resumed.stdout}${resumed.stderr}`,
      )
    },
  },
]

export default checks
