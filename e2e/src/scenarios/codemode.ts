import type { Check } from "../check.ts"
import { expect } from "../world.ts"
import { decisionCall, decisionServer, exported, localProvider, start, UNREACHABLE, writeConfig } from "./providers.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "CM7",
    title: "tools.vibest.generate_decisions is off by default and answers once codemode.vibest enables it",
    run: async (w) => {
      const decisions = decisionServer()

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, UNREACHABLE)
        await w.vibest(["auth", "import"], {
          stdin: exported([{ id: "cred_e2ecodemode", integrationID: "local", label: "default" }]),
        })

        const off = await w.vibest(["mcp", "exec", `return await ${decisionCall}`])
        expect(off.code !== 0 || !off.stdout.includes("0.875"), `generate_decisions without opt-in: ${off.stdout}`)
        await writeConfig(w, {
          providers: localProvider(decisions.url),
          codemode: { vibest: ["project.info", "generate.decisions"] },
        })

        await w.stopDaemon()
        await start(w, UNREACHABLE)
        const on = await w.ok(["mcp", "exec", `const r = await ${decisionCall}; return r.data.answers[0].probability`])
        expect(on.includes("0.875"), `generate_decisions with opt-in: ${on}`)
      } finally {
        decisions.stop()
      }
    },
  },
]

export default checks
