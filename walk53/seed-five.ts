// Seed one slot with Desk plus four colleagues. Stays up so the desktop can attach.
import fs from "node:fs/promises"
import path from "node:path"

import { Slot, until } from "./acceptance/src/slot.ts"

type Listed = { data: Array<{ sessionId: string; title?: string; state: string; execution: { outcome: string | null } | null }> }

const name = process.argv[2] ?? "pair"
const slot = new Slot(name)
const t0 = performance.now()
await slot.make()
const keep = `skip_global_compinit=1\nexport PATH=${JSON.stringify(slot.env().PATH)}\n`
await fs.writeFile(path.join(slot.home, ".zshenv"), keep)
await fs.writeFile(path.join(slot.home, ".zprofile"), keep)
await fs.writeFile(path.join(slot.home, ".profile"), keep)

const shop = await slot.fixtureRepository("shop", "# shop\nA small web shop.\n")
await slot.liveModel()
await slot.start()
await slot.vibest(shop, ["project", "add"])

const launch = async (title: string, prompt: string) => {
  const out = await slot.vibest(
    shop,
    ["api", "session.launch", "--harness", "pi", "--runtime", "hc", "--title", title, "--prompt", prompt],
    90_000,
  )
  const id = /ses_[0-9A-Za-z]{26}/.exec(out)?.[0]
  if (!id) throw new Error(`no session for ${title}: ${out}`)
  return id
}

const session = async (id: string) =>
  (await slot.json<Listed>(shop, ["ls", "--stopped"])).data.find((s) => s.sessionId === id)

const desk = await launch("Desk", "Say ok.")
await until("Desk open", async () => (await session(desk))?.state === "open", 90_000)
await until("Desk replied", async () => (await session(desk))?.execution?.outcome === "completed", 60_000)

const ids: Record<string, string> = { Desk: desk }
for (const title of ["Pack", "Shipping", "Counter", "Stock"]) {
  const id = await launch(title, `Check ${title.toLowerCase()} pickup.`)
  await until(`${title} replied`, async () => (await session(id))?.execution?.outcome === "completed", 60_000)
  ids[title] = id
}

await fs.writeFile(path.join(slot.root, "ids.json"), JSON.stringify(ids))
console.log(`ready (${Math.round(performance.now() - t0)} ms) ${JSON.stringify(ids)}`)
setInterval(() => {}, 1e9)
