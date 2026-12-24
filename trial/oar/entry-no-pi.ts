import { loadClaude, loadOpencode, runHost } from "./host.ts"

const at = process.argv.indexOf("oar-host")

if (at < 0) await import("../../packages/cli/src/main.ts")
else await runHost(process.argv.slice(at + 1), { claude: loadClaude, opencode: loadOpencode })
