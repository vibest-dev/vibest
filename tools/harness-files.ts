import fs from "node:fs"
import path from "node:path"

const root = path.resolve(process.argv[2] ?? ".")
const outdir = path.resolve(process.argv[3] ?? path.join(root, "dist"))
const plugin: { readonly files: Readonly<Record<string, string>> } = await import(path.join(root, "src/plugin.ts"))

for (const [name, text] of Object.entries(plugin.files)) {
  fs.mkdirSync(path.dirname(path.join(outdir, name)), { recursive: true })
  fs.writeFileSync(path.join(outdir, name), text)
}
