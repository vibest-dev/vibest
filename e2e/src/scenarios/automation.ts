import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { expect } from "../world.ts"
import { decisionCall, decisionServer, exported, localProvider, start, UNREACHABLE, writeConfig } from "./providers.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "AUTO8",
    title: "an automation code gate asks a decision model through tools.vibest.generate_decisions",
    run: async (w) => {
      const decisions = decisionServer()

      try {
        await writeConfig(w, {
          providers: localProvider(decisions.url),
          codemode: { vibest: ["generate.decisions"] },
        })

        await start(w, UNREACHABLE)
        await w.vibest(["auth", "import"], {
          stdin: exported([{ id: "cred_e2eautomation", integrationID: "local", label: "default" }]),
        })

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
]

export default checks
