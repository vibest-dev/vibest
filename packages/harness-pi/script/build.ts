import path from "node:path"
import url from "node:url"

import { buildArgs } from "@vibest/harness-build/write"

const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)))
const { outdir, version } = buildArgs()

process.chdir(root)

const result = await Bun.build({
  entrypoints: [path.join(root, "src/extension.ts")],
  outdir,
  naming: "[name].mjs",
  target: "node",
  format: "esm",
  external: ["@earendil-works/*"],
  define: { VIBEST_VERSION: JSON.stringify(version) },
})

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
