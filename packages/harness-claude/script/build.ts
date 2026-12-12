import fs from "node:fs"
import path from "node:path"
import url from "node:url"

import release from "../../cli/package.json" with { type: "json" }
import manifest from "../src/manifest.json" with { type: "json" }

const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)))

const { version } = release

if (version === "") throw new Error("packages/cli/package.json has no version")

const outdir = path.resolve(process.argv[2] ?? path.join(root, "dist"))

const write = (name: string, text: string | Buffer) => {
  fs.mkdirSync(path.dirname(path.join(outdir, name)), { recursive: true })
  fs.writeFileSync(path.join(outdir, name), text)
}

write(".claude-plugin/plugin.json", `${JSON.stringify({ ...manifest, version }, null, 2)}\n`)

for (const name of ["hooks/hooks.json", "README.md", "LICENSE"]) write(name, fs.readFileSync(path.join(root, name)))

write("NOTICE", fs.readFileSync(path.join(root, "..", "..", "NOTICE")))

process.chdir(root)

const result = await Bun.build({
  entrypoints: [path.join(root, "src/plugin.ts")],
  outdir: path.join(outdir, "hooks"),
  naming: "register.mjs",
  target: "browser",
  format: "esm",
  define: { VIBEST_VERSION: JSON.stringify(version) },
})

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
