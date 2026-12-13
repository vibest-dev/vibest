import fs from "node:fs"
import path from "node:path"

import { workspaceCli } from "./cli.ts"

export const writeHarnessFiles = (files: (version: string) => Readonly<Record<string, string>>) => {
  const outdir = path.resolve(process.argv[2] ?? "dist")

  for (const [name, text] of Object.entries(files(workspaceCli().version))) {
    const file = path.join(outdir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
}
