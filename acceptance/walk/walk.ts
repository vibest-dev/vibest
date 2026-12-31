import fs from "node:fs/promises"
import path from "node:path"

import { Slot } from "../src/slot.ts"

const slot = new Slot(process.argv[2] ?? "walk", path.join(await fs.realpath("/tmp"), "dg"))

await slot.make()

const bin = path.join(slot.work, "bin")

await fs.mkdir(bin)

await fs.symlink(await fs.realpath(Bun.which("hc")!), path.join(bin, "hc"))

process.env.PATH = `${bin}:${process.env.PATH}`

for (const name of [".zshenv", ".zprofile", ".zshrc", ".bash_env"]) {
  await fs.writeFile(path.join(slot.home, name), `export PATH="${slot.env().PATH}"\n`)
}

const vibestRepo = await slot.fixtureRepository("vibest", "# Vibest\n\nDesktop client repo.\n")
const websiteRepo = await slot.fixtureRepository("website", "# Website\n\nMarketing site.\n")

await slot.start()

await slot.vibest(vibestRepo, ["project", "add"])

await slot.vibest(websiteRepo, ["project", "add"])

await fs.writeFile(
  path.join(slot.work, "env.sh"),
  Object.entries(slot.env())
    .map(([k, v]) => `export ${k}='${v}'`)
    .join("\n") + "\n",
)

console.log("ready", slot.work)

process.on("SIGTERM", async () => {
  await slot.stop().catch((error) => console.error(String(error)))
  process.exit(0)
})

setInterval(() => {}, 1e9)
