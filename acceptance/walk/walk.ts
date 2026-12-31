import fs from "node:fs/promises"
import path from "node:path"

import { entryRun, type Message, reply, sseHeaders, text } from "../../e2e/src/fake-model.ts"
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

  const shop = await slot.fixtureRepository("shop", "# Shop\n\nA small pricing site for Acme.\n")
  const site = path.join(shop, "site")
  await fs.mkdir(site)

  for (const file of ["index.html", "about.html", "widget.html", "look.css"]) {
    await fs.copyFile(path.join(import.meta.dirname, file), path.join(site, file))
  }

  await slot.ok(shop, ["git", "add", "site/index.html", "site/about.html", "site/widget.html", "site/look.css"])
  await slot.ok(shop, ["git", "commit", "-qm", "Add Acme pricing page"])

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

      await fs.appendFile(
        path.join(slot.work, "received-messages.jsonl"),
        `${JSON.stringify({ at: new Date().toISOString(), text: words })}\n`,
      )

      if (words.includes("Please go through these comments")) {
        await fs.writeFile(path.join(slot.work, "sent-comments-raw.txt"), words)

        while (!(await Bun.file(path.join(slot.work, "go")).exists())) await Bun.sleep(200)
        const page = path.join(site, "index.html")
        const before = await fs.readFile(page, "utf8")
        await fs.writeFile(
          page,
          before
            .replace("Plans for growing teams", "Plans that grow")
            .replace('<button type="button">Contact sales</button>', ""),
        )

        return say(reply("Got all three comments and pictures."))
      }

      return say(reply("The pricing page is in `site/index.html`."))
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
