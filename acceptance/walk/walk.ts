// The slot of a walk: a shop on a GitHub played from beside it, and a Pi whose model does what the client asks for.
// bun acceptance/walk/walk.ts up <slot> stays until it is stopped.
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { entryRun, type Message, reply, sseHeaders, text, toolCall } from "../../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../../e2e/src/world/shadow.ts"
import { Slot } from "../src/slot.ts"

const slot = new Slot(process.argv[2] ?? "walk", path.join(await fs.realpath("/tmp"), "dg"))
await slot.make()
const github = path.join(slot.work, "github")
const bin = path.join(slot.work, "bin")
await fs.mkdir(github)
await fs.mkdir(bin)
await fs.copyFile(path.join(import.meta.dirname, "gh.ts"), path.join(bin, "gh.ts"))
await fs.writeFile(path.join(bin, "gh"), `#!/bin/sh\nexec "${process.execPath}" "${bin}/gh.ts" "$@"\n`, { mode: 0o755 })
for (const tool of ["hc", "pi"]) await fs.symlink(await fs.realpath(Bun.which(tool)!), path.join(bin, tool))
process.env.PATH = `${bin}:${process.env.PATH}`
await fs.writeFile(path.join(slot.home, ".zshenv"), `export PATH="${slot.env().PATH}"\n`)
await fs.copyFile(path.join(slot.home, ".zshenv"), path.join(slot.home, ".zprofile"))
await fs.writeFile(path.join(slot.home, ".zshrc"), `export PATH="${slot.env().PATH}"\nPS1='%1~ %# '\n`)
await fs.writeFile(path.join(slot.home, ".bash_env"), `export PATH="${slot.env().PATH}"\n`)

const bare = path.join(github, "shop.git")
await fs.writeFile(
  path.join(slot.home, ".gitconfig"),
  `[url "${bare}"]\n\tpushInsteadOf = https://github.com/acme/shop.git\n[init]\n\tdefaultBranch = main\n`,
)
const shop = await slot.fixtureRepository("shop", "# Shop\n\nA small web shop.\n\nSay what you sell.\n")
await slot.ok(slot.work, ["git", "init", "-q", "--bare", "-b", "main", bare])
await slot.ok(shop, ["git", "remote", "add", "origin", "https://github.com/acme/shop.git"])
await slot.ok(shop, ["git", "push", "-q", "-u", "origin", "main"])
await slot.ok(shop, ["git", "remote", "set-head", "origin", "main"])

const cart = "export const total = (items) =>\\n  items.reduce((sum, item) => sum + item.price, 0) // TODO: the discounts\\n"
const fixed = "export const total = (items) =>\\n  items.reduce((sum, item) => sum + item.price - item.discount, 0)\\n"
const RULES: Array<[RegExp, string, string]> = [
  [/Add a cart/, `printf '${cart}' > cart.js && printf '# Shop\\n\\nA small web shop with a cart.\\n\\nSay what you sell.\\n' > README.md`, "The shop has a cart: `cart.js` adds up the prices."],
  [/^Commit on a new branch, push it and open a pull request\./m, `sleep 4; git switch -q -c feat/cart; git add -A && git commit -q -m 'Add a cart' && git push -q -u origin feat/cart && gh pr create --draft --title 'Add a cart to the shop' --body 'The shop adds up the prices of what is in the **cart**.'`, "I put the changes on `feat/cart` and opened a draft: https://github.com/acme/shop/pull/14"],
  [/^Commit, push and open a pull request\./m, `sleep 4; git add -A && git commit -q -m 'Add a cart' && git push -q -u origin HEAD && gh pr create --draft --title 'Add a cart to the shop' --body 'The shop adds up the prices of what is in the **cart**.'`, "Opened a draft: https://github.com/acme/shop/pull/14"],
  [/^Commit and push\./m, "sleep 4; git add -A && git commit -q -m 'Say how to pay' && git push -q", "Committed and pushed."],
  [/Fix the failing checks/, `sleep 4; printf '${fixed}' > cart.js && git commit -q -am 'Take off the discounts' && git push -q`, "`test` and `lint` failed on the open TODO. The cart takes off the discounts now, and both pass."],
  [/Resolve the conflicts/, `sleep 4; git fetch -q ${bare} main:refs/remotes/origin/main && git merge -q -X ours -m 'Merge main' origin/main && git push -q`, "Merged `main`. Both had changed the first line of the README; it says both now."],
  [/Say how to pay/, "printf '\\nPay by card.\\n' >> README.md", "The README says how to pay."],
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
    const rule = RULES.find(([is]) => is.test(words))
    if (rule === undefined) return say(reply("ok"))
    return say(messages.at(-1)?.role === "tool" ? reply(rule[2]) : toolCall(`walk-${++calls}-${Date.now()}`, "bash", { command: rule[1] }))
  },
})
await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${model.port}/v1` } })
await piTrust(slot.pi, shop)
await slot.start()
await slot.vibest(shop, ["project", "add"])
await fs.writeFile(path.join(slot.work, "env.sh"), Object.entries(slot.env()).map(([k, v]) => `export ${k}='${v}'`).join("\n") + "\n")
console.log("ready", slot.work, os.hostname().length)
process.on("SIGTERM", async () => {
  await slot.stop().catch((error) => console.error(String(error)))
  model.stop(true)
  process.exit(0)
})
setInterval(() => {}, 1e9)