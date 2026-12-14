import fs from "node:fs"
import path from "node:path"

export const buildArgs = () => {
  const [outdir, version] = process.argv.slice(2)

  if (!outdir || !version) throw new Error("usage: bun script/build.ts <outdir> <version>")

  return { outdir: path.resolve(outdir), version }
}

export const writeHarnessFiles = (files: (version: string) => Readonly<Record<string, string>>) => {
  const { outdir, version } = buildArgs()

  for (const [name, text] of Object.entries(files(version))) {
    const file = path.join(outdir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
}
