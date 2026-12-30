import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"

import { Slot, until } from "./acceptance/src/slot.ts"

type Listed = { data: Array<{ sessionId: string; state: string; execution: { outcome: string | null } | null }> }

const ISSUES = {
  shop: [
    ["Order winter brake pads", "todo"],
    ["Oil stand hinges", "in_progress"],
    ["Check rear wheel tension", "in_review"],
    ["Replace frayed shift cable", "blocked"],
    ["Clean truing stand", "done"],
    ["Repaint front sign", "backlog"],
    ["Old bell supplier note", "canceled"],
  ],
  docs: [
    ["Winter bike care guide", "todo"],
    ["Review docs", "in_progress"],
  ],
} as const

const slot = new Slot("op")
const t0 = performance.now()
await slot.make()
const keepPath = `skip_global_compinit=1\nexport PATH=${JSON.stringify(slot.env().PATH)}\n`
await fs.writeFile(path.join(slot.home, ".zshenv"), keepPath)
await fs.writeFile(path.join(slot.home, ".zprofile"), keepPath)
await fs.writeFile(path.join(slot.home, ".profile"), keepPath)

const shop = await slot.fixtureRepository("shop", "# Bike Workshop\nA small community bike-repair workshop.\n")
await fs.writeFile(
  path.join(shop, "menu.md"),
  "# Service Menu\n\n- Brake tune: £18\n- Gear index: £22\n- Puncture repair: £12\n",
)
await fs.writeFile(
  path.join(shop, "flyer.html"),
  "<!doctype html><html><head><title>Saturday Clinic</title></head><body><h1>Saturday Clinic</h1><p>Free tire checks 09:00–12:00.</p></body></html>\n",
)
await fs.writeFile(path.join(shop, "notes.txt"), "Order spare inner tubes before Friday.\n")
await fs.writeFile(path.join(shop, "NOTES.md"), "# Workshop Notes\n\nSweep stand area after each repair.\n")
execFileSync("git", ["add", "menu.md", "flyer.html", "notes.txt", "NOTES.md"], { cwd: shop, env: slot.env() })
execFileSync(
  "git",
  ["-c", "user.name=Sam", "-c", "user.email=sam@shop.example", "commit", "-m", "Add service menu, flyer, and notes"],
  { cwd: shop, env: slot.env() },
)

const docs = await slot.fixtureRepository("docs", "# docs\nWinter bike care manuals.\n")
await slot.liveModel()
await slot.start()

for (const [repo, issues] of [
  [shop, ISSUES.shop],
  [docs, ISSUES.docs],
] as const) {
  await slot.vibest(repo, ["project", "add"])
  for (const [title, status] of issues) await slot.vibest(repo, ["issue", "create", title, "--status", status])
}
await slot.vibest(docs, ["attention", "open", "Review docs", "--issue", "2"])

const opened = await slot.vibest(shop, ["--harness", "pi", "--runtime", "hc", "--detach"], 90_000)
const id = /ses_[0-9A-Za-z]{26}/.exec(opened)?.[0]
if (!id) throw new Error(`vibest --detach printed no session id: ${opened}`)

const session = async () => (await slot.json<Listed>(shop, ["ls", "--stopped"])).data.find((s) => s.sessionId === id)
await until("the root session to be open", async () => (await session())?.state === "open", 90_000)
await slot.vibest(shop, ["send", id, "--", "Say ok."])
await until("the root session's reply", async () => (await session())?.execution?.outcome === "completed", 35_000)
await slot.vibest(shop, ["stop", id])
await until("the root session to stop", async () => (await session())?.state === "stopped", 30_000)
await fs.appendFile(path.join(slot.home, ".zshrc"), "PS1='%1~ %# '\n")

console.log(`ready (${Math.round(performance.now() - t0)} ms)`)
setInterval(() => {}, 1e9)
