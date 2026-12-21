import fs from "node:fs/promises"
import path from "node:path"

import type { Check } from "../check.ts"
import { decisionCall, decisionServer, localProvider, writeConfig, saveKey } from "../fixtures/decision-provider.ts"
import { echoMcpServer } from "../fixtures/echo-mcp.ts"
import { expect } from "../world.ts"

const outputFile = (out: string) => /"outputFile":\s*"([^"]+)"/.exec(out)?.[1]

const checks: ReadonlyArray<Check> = [
  {
    id: "MCP7",
    title:
      "an oversized MCP result or CodeMode value from a session is saved in its project scratchpad, and from a terminal with no session in ~/.vibest/tool-output",
    run: async (w) => {
      const echo = echoMcpServer()

      try {
        await fs.writeFile(
          path.join(w.vibestHome, "mcp.json"),
          JSON.stringify({ mcpServers: { echo: { type: "remote", url: echo.url, oauth: false, protocol: "legacy" } } }),
        )
        await w.entry()

        const repository = await fs.realpath(w.repository)

        const projects = (
          JSON.parse(await w.ok(["project", "ls"])) as { data: ReadonlyArray<{ projectId: string; directory: string }> }
        ).data

        const project = projects.find((p) => p.directory === repository || p.directory === w.repository)
        expect(project !== undefined, `the project of ${w.repository}: ${JSON.stringify(projects)}`)
        const scratchpad = `/${project!.projectId}/scratchpad`

        for (const args of [
          ["mcp", "call", "echo", "big", "{}", "--full"],
          ["mcp", "exec", "return await tools.echo.big({})", "--full"],
        ]) {
          const out = await w.okViaEntry(args)
          const file = outputFile(out)
          expect(
            file !== undefined && path.dirname(file).endsWith(scratchpad) && !file.startsWith(w.vibestHome),
            `vibest ${args.join(" ")} from a session: ${out}`,
          )
          expect((await fs.readFile(file!, "utf8")).includes("spill me"), `${file} holds the full output`)
        }

        const direct = outputFile(await w.ok(["mcp", "call", "echo", "big", "{}"]))
        expect(
          direct !== undefined && path.dirname(direct) === path.join(w.vibestHome, "tool-output"),
          `vibest mcp call from a terminal: ${direct}`,
        )
      } finally {
        echo.stop()
      }
    },
  },
  {
    id: "CM7",
    title: "tools.vibest.experimental_generate_decisions is off by default and answers once codemode.vibest enables it",
    run: async (w) => {
      const decisions = decisionServer()

      try {
        await writeConfig(w, { providers: localProvider(decisions.url) })
        await w.ok(["server", "start"])
        await saveKey(w, "local")

        const off = await w.vibest(["mcp", "exec", `return await ${decisionCall}`])
        expect(
          off.code !== 0 || !off.stdout.includes("0.875"),
          `experimental_generate_decisions without opt-in: ${off.stdout}`,
        )
        await writeConfig(w, {
          providers: localProvider(decisions.url),
          codemode: { vibest: ["project.current", "experimental.generate.decisions"] },
        })

        await w.stopServer()
        await w.ok(["server", "start"])
        const on = await w.ok(["mcp", "exec", `const r = await ${decisionCall}; return r.answers[0].probability`])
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
      await writeConfig(w, { codemode: { vibest: ["project.current", "generate.decisions"] } })
      await w.ok(["server", "start"])
      const report = (await w.vibest(["doctor"])).stdout

      expect(
        report.includes('"generate.decisions"') && report.includes("experimental.generate.decisions"),
        `doctor: ${report}`,
      )
    },
  },
]

export default { source: import.meta.filename, checks }
