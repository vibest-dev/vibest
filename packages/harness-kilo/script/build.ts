import fs from "node:fs"
import path from "node:path"
import url from "node:url"

import { buildArgs } from "@vibest/harness-build/write"

const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)))
const { outdir, version } = buildArgs()

process.chdir(root)

const result = await Bun.build({
  entrypoints: [path.join(root, "src/server.ts"), path.join(root, "src/tui.ts")],
  outdir,
  naming: "[name].mjs",
  target: "node",
  format: "esm",
  define: { VIBEST_VERSION: JSON.stringify(version) },
})

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

fs.writeFileSync(path.join(outdir, "tui.json"), JSON.stringify({ plugin: ["./tui.mjs"] }))
