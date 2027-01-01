import fs from "node:fs/promises"
import path from "node:path"

import { Slot } from "../acceptance/src/slot.ts"

const oldApp = process.argv[2]
const newApp = process.argv[3]

if (!oldApp || !newApp) {
  console.error("usage: bun walk/run-probe-tray.ts <old Vibest.app> <new Vibest.app>")
  process.exit(2)
}

const root = path.resolve(import.meta.dirname, "..")
const outDir = path.join(root, "walk/out/probe-tray")

await fs.mkdir(outDir, { recursive: true })

const slot = new Slot("probe", path.join(await fs.realpath("/tmp"), "dg"))

try {
  await slot.make()

  const bin = path.join(slot.work, "bin")

  await fs.mkdir(bin, { recursive: true })

  const hcPath = Bun.which("hc")

  if (!hcPath) throw new Error("missing hc")

  await fs.symlink(await fs.realpath(hcPath), path.join(bin, "hc"))
  process.env.PATH = `${bin}:${process.env.PATH}`

  const alphaDir = await slot.fixtureRepository("alpha", "# Alpha\n")

  await slot.ok(alphaDir, ["git", "remote", "add", "origin", "https://github.com/me/alpha.git"])
  await slot.start()
  await slot.vibest(alphaDir, ["project", "add"])
  await slot.vibest(alphaDir, ["attention", "open", "Ship the Rune upgrade to beta?"])

  const worldPath = path.join(slot.work, "world.json")

  await fs.writeFile(worldPath, JSON.stringify({ env: slot.env() }, null, 2))

  const probe = Bun.spawn(
    ["python3", "-u", path.join(root, "walk/probe_dark_tray.py"), oldApp, newApp, worldPath, outDir],
    { stdio: ["ignore", "inherit", "inherit"] },
  )

  process.exitCode = await probe.exited
} finally {
  await slot.remove().catch(() => {})
}
