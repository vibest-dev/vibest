import fs from "node:fs"
import path from "node:path"

import { buildBinaries } from "../../packages/cli/script/build.ts"

const out = path.resolve(process.argv[2]!)
const harnessesDir = path.join(out, "harnesses")
const webDir = path.join(out, "no-web")
fs.mkdirSync(webDir, { recursive: true })

const build = async (name: string, entry?: string) => {
  const outfile = path.join(out, name)
  const prebuiltHarnesses = fs.existsSync(harnessesDir)

  const code = await buildBinaries([{ outfile }], {
    harnessesDir,
    prebuiltHarnesses,
    webDir,
    ...(entry !== undefined && { entry: path.join(import.meta.dirname, entry) }),
  })

  if (code !== 0) process.exit(code)
  console.log(`${name}: ${fs.statSync(outfile).size} bytes`)

  return [name, fs.statSync(outfile).size] as const
}

const sizes = [
  await build("vibestd"),
  await build("vibestd-oar-no-pi", "entry-no-pi.ts"),
  await build("vibestd-oar", "entry.ts"),
]

fs.writeFileSync(path.join(out, "sizes.json"), JSON.stringify(Object.fromEntries(sizes), null, 2))
