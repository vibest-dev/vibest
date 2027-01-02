import path from "node:path"
import url from "node:url"

import { buildArgs } from "@vibest/harness-build/write"

const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)))
const { outdir, version } = buildArgs()
const entry = process.argv.includes("omp") ? "src/omp.ts" : "src/extension.ts"

process.chdir(root)

const result = await Bun.build({
  entrypoints: [path.join(root, entry)],
  outdir,
  naming: "extension.mjs",
  target: "node",
  format: "esm",
  external: ["@earendil-works/*"],
  define: { VIBEST_VERSION: JSON.stringify(version) },
})

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
