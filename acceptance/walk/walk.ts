import fs from "node:fs/promises"
import path from "node:path"

import { entryRun, type Message, reply, sseHeaders, text, toolCall } from "../../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../../e2e/src/world/shadow.ts"
import { Slot } from "../src/slot.ts"

const main = async () => {
  const slot = new Slot(process.argv[2] ?? "walk", path.join(await fs.realpath("/tmp"), "dg"))
  await slot.make()
  const bin = path.join(slot.work, "bin")
  await fs.mkdir(bin)

  for (const tool of ["hc", "pi"]) {
    const found = Bun.which(tool)

    if (found === null) throw new Error(`missing tool: ${tool}`)
    await fs.symlink(await fs.realpath(found), path.join(bin, tool))
  }

  process.env.PATH = `${bin}:${process.env.PATH}`

  for (const name of [".zshenv", ".zprofile", ".zshrc", ".bash_env"]) {
    await fs.writeFile(path.join(slot.home, name), `export PATH="${slot.env().PATH}"\n`)
  }

  const shop = await slot.fixtureRepository("shop", "# Shop\n\nA small web shop.\n")
  await fs.writeFile(path.join(shop, "secret.txt"), "TOP_SECRET_OUTSIDE\n")
  const site = path.join(shop, "site")
  await fs.mkdir(site)

  for (const file of ["pricing.html", "more.html", "look.css", "page.js"]) {
    await fs.copyFile(path.join(import.meta.dirname, file), path.join(site, file))
  }

  await fs.writeFile(path.join(site, ".hidden.txt"), "TOP_SECRET_HIDDEN\n")
  await fs.symlink("../secret.txt", path.join(site, "escape.txt"))
  await slot.ok(shop, ["git", "add", "site/pricing.html", "site/more.html", "site/look.css", "site/page.js"])
  await slot.ok(shop, ["git", "commit", "-qm", "Add pricing page"])

  const rules: ReadonlyArray<readonly [RegExp, string, string]> = [
    [
      /Update the Team plan/,
      "sleep 1; sed -i '' -e 's/Per person, each month\\./Per person, each month, for up to 10 people./' site/pricing.html",
      "The Team plan now says for up to 10 people.",
    ],
  ]

  let calls = 0

  const model = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (req) => {
      const body: { messages?: Array<Message> } = await req.json()
      const messages = body.messages ?? []
      const say = (words: string) => new Response(words, { headers: sseHeaders })
      const entry = entryRun(messages)

      if (entry !== undefined) return say(entry)
      const words = text(messages.findLast((m) => m.role === "user"))
      await fs.writeFile(path.join(slot.work, "asked.txt"), words)
      const rule = rules.find(([pattern]) => pattern.test(words))

      if (rule === undefined) return say(reply("The page is in `site/pricing.html`."))

      if (messages.at(-1)?.role === "tool") return say(reply(rule[2]))
      calls += 1

      return say(toolCall(`walk-${calls}-${Date.now()}`, "bash", { command: rule[1] }))
    },
  })

  await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${model.port}/v1` } })
  await piTrust(slot.pi, shop)
  const other = await slot.fixtureRepository("other", "# Other\n\nA second project.\n")
  await slot.start()
  await slot.vibest(shop, ["project", "add"])
  await slot.vibest(other, ["project", "add"])

  const envLines = Object.entries(slot.env())
    .map(([k, v]) => `export ${k}='${v}'`)
    .join("\n")

  await fs.writeFile(path.join(slot.work, "env.sh"), `${envLines}\n`)
  console.log("ready", slot.work)

  process.on("SIGTERM", async () => {
    await slot.stop().catch((error) => console.error(String(error)))
    model.stop(true)
    process.exit(0)
  })
  setInterval(() => {}, 1e9)
}

await main()
