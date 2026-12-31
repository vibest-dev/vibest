import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { entryRun, type Message, reply, sseHeaders, text } from "../../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../../e2e/src/world/shadow.ts"
import { Slot } from "../src/slot.ts"

const pickLanIp = () => {
  const ifaces = os.networkInterfaces()

  for (const name of ["en0", "en1", ...Object.keys(ifaces)]) {
    for (const addr of ifaces[name] ?? []) {
      if (addr.family === "IPv4" && !addr.internal) return { name, ip: addr.address }
    }
  }

  throw new Error("no non-loopback IPv4 interface found")
}

const { name: ifaceName, ip } = pickLanIp()

const pricingHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Acme Pricing</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 0; padding: 36px 40px; line-height: 1.5; background: #ffffff; color: #111111; }
    @media (prefers-color-scheme: dark) { body { background: #141416; color: #f4f4f5; } a { color: #93c5fd; } .card { border-color: #2e2e34; background: #1c1c20; } }
    h1 { font-size: 28px; margin: 0 0 24px; }
    .card { border: 1px solid #d4d4d8; border-radius: 12px; padding: 20px 24px; max-width: 420px; margin-bottom: 24px; }
    h2 { font-size: 22px; margin: 0 0 8px; }
    p { font-size: 16px; margin: 0 0 12px; }
    a { font-size: 16px; color: #1d4ed8; }
  </style>
</head>
<body>
  <h1>Acme Plans</h1>
  <section class="card">
    <h2 id="team">Team plan</h2>
    <p id="price">$24 per person, each month.</p>
  </section>
  <p><a id="about-link" href="/about">About Acme</a></p>
  <p><a id="report-link" href="/report.zip">Download report</a></p>
</body>
</html>`

const aboutHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>About Acme</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 0; padding: 36px 40px; line-height: 1.5; background: #ffffff; color: #111111; }
    @media (prefers-color-scheme: dark) { body { background: #141416; color: #f4f4f5; } a { color: #93c5fd; } }
    h1 { font-size: 28px; margin: 0 0 20px; }
    p { font-size: 16px; margin: 0 0 16px; }
    a { font-size: 16px; color: #1d4ed8; }
  </style>
</head>
<body>
  <h1 id="about">About our team</h1>
  <p>We build calm tools for small teams.</p>
  <p><a id="back-link" href="/pricing#team">Back to pricing</a></p>
</body>
</html>`

const plain = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 0; padding: 36px 40px; line-height: 1.5; }
    h1 { font-size: 28px; margin: 0 0 24px; }
    section { height: 1600px; }
    button { font-size: 16px; }
  </style>
</head>
<body>${body}</body>
</html>`

const guideHtml = plain(
  "Guide",
  `<section id="setup"><h1>Setup steps</h1></section><section id="usage"><h1>Usage notes</h1></section>`,
)

const appHtml = plain(
  "Board",
  `<main id="view"></main>
<script>
  const views = {
    "/app": '<h1 id="board">Board columns</h1><p><button data-to="/app/list">Open list</button></p>',
    "/app/list": '<h1 id="list">List rows</h1><p><button data-to="/app">Show board</button></p>',
  }
  const view = document.getElementById("view")
  view.innerHTML = views[location.pathname]
  view.addEventListener("click", (event) => {
    const to = event.target.dataset.to
    if (!to) return
    history.pushState({}, "", to)
    view.innerHTML = views[to]
  })
</script>`,
)

const httpServer = Bun.serve({
  hostname: "0.0.0.0",
  port: 0,
  idleTimeout: 0,
  fetch: (req) => {
    const pathname = new URL(req.url).pathname

    if (pathname === "/pricing") {
      return new Response(pricingHtml, { headers: { "Content-Type": "text/html; charset=utf-8" } })
    }

    if (pathname === "/about") {
      return new Response(aboutHtml, { headers: { "Content-Type": "text/html; charset=utf-8" } })
    }

    const html = pathname === "/guide" ? guideHtml : pathname.startsWith("/app") ? appHtml : undefined

    if (html) return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } })

    if (pathname === "/report.zip") {
      return new Response("zip", {
        headers: { "Content-Type": "application/zip", "Content-Disposition": "attachment; filename=report.zip" },
      })
    }

    if (pathname === "/hang") {
      return new Promise<Response>(() => {})
    }

    return new Response("Not found", { status: 404 })
  },
})

const pricingUrl = `http://${ip}:${httpServer.port}/pricing`
const aboutUrl = `http://${ip}:${httpServer.port}/about`
const hangUrl = `http://${ip}:${httpServer.port}/hang`
const httpsUrl = "https://example.com/"
const setupUrl = `http://${ip}:${httpServer.port}/guide#setup`
const usageUrl = `http://${ip}:${httpServer.port}/guide#usage`
const appUrl = `http://${ip}:${httpServer.port}/app`

const selfCheck = await fetch(pricingUrl)

if (!selfCheck.ok) throw new Error(`self-check failed for ${pricingUrl}: ${selfCheck.status}`)

const slot = new Slot(process.argv[2] ?? "walk", path.join(await fs.realpath("/tmp"), "dg"))

await slot.make()

const bin = path.join(slot.work, "bin")

await fs.mkdir(bin)

for (const tool of ["hc", "pi"]) await fs.symlink(await fs.realpath(Bun.which(tool)!), path.join(bin, tool))

process.env.PATH = `${bin}:${process.env.PATH}`

for (const name of [".zshenv", ".zprofile", ".zshrc", ".bash_env"]) {
  await fs.writeFile(path.join(slot.home, name), `export PATH="${slot.env().PATH}"\n`)
}

const shop = await slot.fixtureRepository("shop", "# Shop\n\nA small web shop.\n")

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

    const asked = messages.findLast((m) => m.role === "user")
    const words = text(asked)

    await fs.writeFile(path.join(slot.work, "asked.txt"), words)
    await fs.appendFile(path.join(slot.work, "asked-all.jsonl"), JSON.stringify({ at: Date.now(), words }) + "\n")

    return say(reply(words.includes("Approved.") ? "Got the pricing comments." : "Ready for your review."))
  },
})

await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${model.port}/v1` } })

await piTrust(slot.pi, shop)

await slot.start()

await slot.vibest(shop, ["project", "add"])

await slot.vibest(shop, ["issue", "create", "Pay with Apple Pay"])

await fs.mkdir(path.join(shop, "src"), { recursive: true })

await fs.mkdir(path.join(shop, "sheets/notes"), { recursive: true })

await fs.writeFile(
  path.join(shop, "plan.md"),
  `# Payments rollout plan\n\nApple Pay uses the existing merchant account and keeps cards intact.\n\nSee [the flag](src/pay.ts:12) before the rollout.\n\n1. Serve the verification file.\n2. Enable it for a tenth of sessions.\n`,
)

await fs.writeFile(
  path.join(shop, "src/pay.ts"),
  Array.from({ length: 30 }, (_, i) =>
    i === 11 ? "if (flags.applePay) showSheet()" : `const line${i + 1} = true`,
  ).join("\n"),
)

await fs.writeFile(
  path.join(shop, "checkout.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#f4f4f5"/><rect x="24" y="24" width="272" height="44" rx="8" fill="#18181b"/><rect x="24" y="136" width="180" height="32" rx="6" fill="#2563eb"/></svg>`,
)

await fs.writeFile(path.join(shop, "sheets/cart.txt"), "cart")

await fs.writeFile(path.join(shop, "report.pdf"), new Uint8Array(1_200_000))

await fs.writeFile(
  path.join(shop, "mock.html"),
  `<!doctype html><meta charset="utf-8"><title>Mock</title><style>body{font-family:-apple-system;margin:0;background:#2563eb;color:#fff;padding:60px}h1{font-size:96px}</style><h1>Checkout mock</h1><p style="font-size:40px">Laid out 1280 wide.</p>${Array.from({ length: 40 }, (_, i) => `<p style="font-size:32px;margin:0;padding:24px;background:${i % 2 ? "#1e40af" : "#3b82f6"}">Line ${i + 1} of the basket</p>`).join("")}`,
)

await fs.writeFile(
  path.join(slot.work, "urls.json"),
  JSON.stringify({ ifaceName, ip, pricingUrl, aboutUrl, httpsUrl, hangUrl, setupUrl, usageUrl, appUrl }, null, 2),
)

await fs.writeFile(
  path.join(slot.work, "env.sh"),
  Object.entries(slot.env())
    .map(([k, v]) => `export ${k}='${v}'`)
    .join("\n") + "\n",
)

console.log("ready", slot.work, pricingUrl)

process.on("SIGTERM", async () => {
  await slot.stop().catch((error) => console.error(String(error)))
  httpServer.stop(true)
  model.stop(true)
  process.exit(0)
})

setInterval(() => {}, 1e9)
