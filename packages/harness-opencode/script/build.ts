import path from "node:path"
import url from "node:url"

const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)))
const outdir = path.resolve(process.argv[2] ?? path.join(root, "dist"))

process.chdir(root)

const version = JSON.parse(await Bun.file(new URL("../../cli/package.json", import.meta.url)).text()).version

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
