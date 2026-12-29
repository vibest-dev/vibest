import { execFileSync } from "node:child_process"
import fs from "node:fs/promises"
import path from "node:path"

import { Slot, until } from "./acceptance/src/slot.ts"

type Listed = { data: Array<{ sessionId: string; state: string; execution: { outcome: string | null } | null }> }

const ISSUES = {
  shop: [
    ["Print counter flyers", "todo"],
    ["Fix checkout total", "in_progress"],
    ["Add search", "in_review"],
    ["Write release notes", "blocked"],
    ["Drop legacy API", "done"],
    ["Dark mode", "backlog"],
    ["Old payment idea", "canceled"],
  ],
  docs: [
    ["Getting started guide", "todo"],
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
console.log("slot PATH:", slot.env().PATH)

const shop = await slot.fixtureRepository("shop", "# Print Shop\nA small neighborhood print shop.\n")
await fs.writeFile(path.join(shop, "menu.md"), "# Print Menu\n\n- Business cards: £18\n- Flyers (100): £24\n- Posters (A3): £6\n")
await fs.writeFile(path.join(shop, "notes.txt"), "Order recycled cream paper before Friday.\n")
await fs.writeFile(path.join(shop, "NOTES.md"), "# Shop Notes\n\nKeep the front display tidy before 09:00.\n")
execFileSync("git", ["add", "menu.md", "notes.txt", "NOTES.md"], { cwd: shop, env: slot.env() })
execFileSync("git", ["-c", "user.name=Sam", "-c", "user.email=sam@shop.example", "commit", "-m", "Add print shop menu and notes"], { cwd: shop, env: slot.env() })

const docs = await slot.fixtureRepository("docs", "# docs\nThe shop's user guide.\n")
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
