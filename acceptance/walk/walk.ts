// The slot of a walk: a shop with a page, and a Pi whose model changes the page when the comments come.
// bun acceptance/walk/walk.ts <slot> stays until it is stopped.
import fs from "node:fs/promises"
import path from "node:path"

import { entryRun, type Message, reply, sseHeaders, text, toolCall } from "../../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../../e2e/src/world/shadow.ts"
import { Slot } from "../src/slot.ts"

const slot = new Slot(process.argv[2] ?? "walk", path.join(await fs.realpath("/tmp"), "dg"))
await slot.make()
const bin = path.join(slot.work, "bin")
await fs.mkdir(bin)
for (const tool of ["hc", "pi"]) await fs.symlink(await fs.realpath(Bun.which(tool)!), path.join(bin, tool))
process.env.PATH = `${bin}:${process.env.PATH}`
for (const name of [".zshenv", ".zprofile", ".zshrc", ".bash_env"])
  await fs.writeFile(path.join(slot.home, name), `export PATH="${slot.env().PATH}"\n`)

const shop = await slot.fixtureRepository("shop", "# Shop\n\nA small web shop.\n")
const site = path.join(shop, "site")
await fs.mkdir(site)
for (const file of ["pricing.html", "more.html", "look.css", "page.js"]) await fs.copyFile(path.join(import.meta.dirname, file), path.join(site, file))
await slot.ok(shop, ["git", "add", "site"])
await slot.ok(shop, ["git", "commit", "-qm", "A page"])

const RULES: Array<[RegExp, string, string]> = [
  [/Please go through these comments/, "sleep 8; sed -i '' -e 's/Per person, each month\\./Per person, each month, for up to 10 people./' site/pricing.html", "The Team plan says for how many people it is."],
]
let calls = 0
const model = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: async (req) => {
    const { messages = [] } = (await req.json()) as { messages?: Array<Message> }
    const say = (words: string) => new Response(words, { headers: sseHeaders })
    const entry = entryRun(messages)
    if (entry !== undefined) return say(entry)
    const asked = messages.findLast((m) => m.role === "user")
    const words = Array.isArray(asked?.content) ? asked.content.map((c) => (c as { text?: string }).text ?? "").join("\n") : text(asked)
    await fs.writeFile(path.join(slot.work, "asked.txt"), words)
    const rule = RULES.find(([is]) => is.test(words))
    if (rule === undefined) return say(reply("The page is in site/pricing.html."))
    return say(messages.at(-1)?.role === "tool" ? reply(rule[2]) : toolCall(`walk-${++calls}-${Date.now()}`, "bash", { command: rule[1] }))
  },
})
await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${model.port}/v1` } })
await piTrust(slot.pi, shop)
await slot.start()
await slot.vibest(shop, ["project", "add"])
await fs.writeFile(path.join(slot.work, "env.sh"), Object.entries(slot.env()).map(([k, v]) => `export ${k}='${v}'`).join("\n") + "\n")
console.log("ready", slot.work)
process.on("SIGTERM", async () => {
  await slot.stop().catch((error) => console.error(String(error)))
  model.stop(true)
  process.exit(0)
})
setInterval(() => {}, 1e9)
