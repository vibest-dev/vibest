import type { Runtime } from "@botiverse/oar"

import { loadClaude, loadOpencode, runHost } from "./host.ts"

const at = process.argv.indexOf("oar-host")

if (at < 0) await import("../../packages/cli/src/main.ts")
else
  await runHost(process.argv.slice(at + 1), {
    claude: loadClaude,
    opencode: loadOpencode,
    pi: async (config) =>
      (await import("@botiverse/oar/runtimes/pi")).createPiRuntime({
        execution: "subprocess",
        command: "pi",
        ...(config?.piArgs && { args: config.piArgs }),
      }) as Runtime,
  })
