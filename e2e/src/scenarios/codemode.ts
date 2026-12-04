import type { Check } from "../check.ts"
import { expect } from "../world.ts"
import { decisionCall, decisionServer, localProvider, start, UNREACHABLE, writeConfig, saveKey } from "./providers.ts"

const checks: ReadonlyArray<Check> = [
  {
    id: "CM7",
    title: "tools.vibest.experimental_generate_decisions is off by default and answers once codemode.vibest enables it",
    run: async (w) => {
      const decisions = decisionServer()

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await start(w, UNREACHABLE)
        await saveKey(w, "local")

        const off = await w.vibest(["mcp", "exec", `return await ${decisionCall}`])
        expect(
          off.code !== 0 || !off.stdout.includes("0.875"),
          `experimental_generate_decisions without opt-in: ${off.stdout}`,
        )
        await writeConfig(w, {
          providers: localProvider(decisions.url),
          codemode: { vibest: ["project.info", "experimental.generate.decisions"] },
        })

        await w.stopServer()
        await start(w, UNREACHABLE)
        const on = await w.ok(["mcp", "exec", `const r = await ${decisionCall}; return r.data.answers[0].probability`])
        expect(on.includes("0.875"), `experimental_generate_decisions with opt-in: ${on}`)
      } finally {
        decisions.stop()
      }
    },
  },
  {
    id: "CM8",
    title: "vibest doctor reports a codemode.vibest key CodeMode does not offer, with the valid keys",
    run: async (w) => {
      await writeConfig(w, { codemode: { vibest: ["project.info", "generate.decisions"] } })
      await w.ok(["server", "start"])
      const report = await w.ok(["doctor"])

      expect(
        report.includes('"generate.decisions"') && report.includes("experimental.generate.decisions"),
        `doctor: ${report}`,
      )
    },
  },
]

export default checks
