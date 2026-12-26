// The shop of an invented company: thirty issues, what agents wrote for them, pull requests, and agents in every state.
import fs from "node:fs/promises"
import path from "node:path"

import * as cli from "@vibest/cli/workspace"

import { Slot } from "./slot.ts"
import { entryModel } from "../../e2e/src/fake-model.ts"
import { piShadow, piTrust } from "../../e2e/src/world/shadow.ts"

const slot = new Slot("issues")
await slot.make()
const market = await slot.fixtureRepository("market", "# market\nA small web shop.\n")
await slot.ok(market, ["git", "remote", "add", "origin", "https://github.com/acme/market.git"])

// The scripted model answers; a message with "break here" gets an error, as from a provider that is out of order.
const inner = entryModel()
const model = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: async (req) => {
    const body = await req.text()
    const { messages = [] } = JSON.parse(body || "{}")
    if (JSON.stringify(messages.at(-1) ?? "").includes("break here"))
      return Response.json({ error: { message: "The model is not there", type: "invalid_request_error" } }, { status: 400 })
    return fetch(inner.url.replace("/v1", "") + new URL(req.url).pathname, { method: req.method, headers: { "content-type": "application/json" }, body })
  },
})
await piShadow(slot.pi, "first-run", { fake: { baseUrl: `http://127.0.0.1:${model.port}/v1` } })
await piTrust(slot.pi, market)
await fs.copyFile(path.resolve("issues-walk/gh"), path.join(path.dirname(cli.binary), "gh"))
await fs.chmod(path.join(path.dirname(cli.binary), "gh"), 0o755)
await slot.start()
const v = (...args: string[]) => slot.vibest(market, args, 120_000)
await v("project", "add")
const listed = JSON.parse(await v("project", "ls")).data.find((p: any) => p.directory?.endsWith("/market"))
const folder = path.join(slot.vibestHome, "projects", listed.projectId, "artifacts")
await fs.mkdir(folder, { recursive: true })

const pull = (n: number) => `https://github.com/acme/market/pull/${n}`
const notes: Record<string, string> = {
  "cart-survey.md": "# How other shops show a cart\n\nThree of five keep the total in sight while a person scrolls.\n",
  "cart-design.md": "# The cart, one page instead of three\n\n- The total stays in sight.\n- A discount is a line of its own.\n",
  "cart-numbers.md": "# What the change is expected to bring\n\nFewer people leave between the cart and the payment.\n",
  "refund-steps.md": "# Refunds, step by step\n\n1. The person asks.\n2. The shop agrees.\n3. The money goes back.\n",
  "search-words.md": "# Words people search for\n\nMost searches have two words.\n",
}
for (const [name, text] of Object.entries(notes)) await fs.writeFile(path.join(folder, name), text)

const issues: Array<[string, string, ...string[]]> = [
  ["Old payment idea", "canceled"],
  ["Sell gift cards in the shop window", "canceled"],
  ...Array.from({ length: 24 }, (_, i): [string, string] => [`Repair ${i + 1} of the spring list`, "done"]),
  ["Learn from the market in the old town: people who sell there know every customer by name (record it, consider later)", "backlog"],
  ["Dark mode for the shop", "backlog"],
  ["A copy of the shop for people who only want to try it", "backlog"],
  ["Search the text of old orders", "backlog", "artifacts/search-words.md"],
  ["Pay with the phone at the counter", "backlog"],
  ["Several people look after one shop", "backlog"],
  ["Ask before an order is sent twice", "backlog"],
  ["Orders of a closed shop cannot be put away by anybody but the owner, who may be on holiday for weeks and then finds them all at once", "todo"],
  ["The five second limit of the payment page is too short on slow machines and hides the other messages", "todo"],
  ["A person at another counter can read an order that a third one took", "todo"],
  ["Put away a shelf that still has goods on it", "todo"],
  ["Give the stock check more than five seconds", "todo"],
  ["Prices with and without tax", "todo"],
  ["Which parts of the shop can be extensions", "in_progress"],
  ["Read an order without reading the whole history", "in_progress"],
  ["Use the shop as a customer every week, repair what is found", "in_progress"],
  ["Release 0.8", "in_progress"],
  ["Pair a phone with the counter", "in_progress", "artifacts/refund-steps.md"],
  ["Bring the core of the counter program into the web page", "in_progress"],
  ["Refunds: the customer sees each step", "in_progress", "artifacts/refund-steps.md", pull(29)],
  ["An order page that is easy to read and to use", "in_progress"],
  ["Customers and their questions", "in_review", "artifacts/search-words.md"],
  ["Questions of other customers, and text while it is written", "in_review", "artifacts/refund-steps.md"],
  ["Pictures with an order, what waits, size and colour", "in_review", "artifacts/cart-design.md"],
  ["Trial of the shop: everywhere, on every phone", "in_review", "artifacts/cart-numbers.md"],
  ["The cart: one page instead of three, with every discount in the total", "in_review", "artifacts/cart-survey.md", "artifacts/cart-design.md", "artifacts/cart-numbers.md", pull(31), "https://example.com/plan"],
  ["Memory check of the counter", "in_review", pull(28)],
]
const number = new Map<string, number>()
for (const [title, status, ...artifacts] of issues) {
  const made = JSON.parse(await v("issue", "create", title, "--status", status, ...artifacts.flatMap((a) => ["--artifact", a])))
  number.set(title, made.number)
}
const of = (words: string) => String([...number].find(([title]) => title.startsWith(words))![1])
const script = (command: string) => `vbe-entry-run:${crypto.randomUUID()}:${Buffer.from(command).toString("base64")}`
const ids: Record<string, string> = {}
const root = /ses_[0-9A-Za-z]{26}/.exec(await v("--harness", "pi", "--runtime", "hc", "--detach"))![0]
await Bun.sleep(5_000)
const agent = async (issue: string, title: string, message: string) => {
  const run = Bun.spawn([cli.binary, "run", "--harness", "pi", "--runtime", "hc", "--agent", "general", "--title", title, "--issue", of(issue), "--", message],
    { cwd: market, env: { ...slot.env(), VIBEST_SESSION_ID: root }, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  void run.exited.then(async (code) => console.log(title, code, (await new Response(run.stdout).text()).slice(0, 200), (await new Response(run.stderr).text()).slice(0, 300)))
  for (let i = 0; i < 120 && !ids[title]; i++) {
    await Bun.sleep(500)
    const found = JSON.parse(await v("ls", "--stopped")).data.find((s: any) => s.title === title)
    if (found) ids[title] = found.sessionId
  }
  console.log("agent", title, ids[title])
}
await agent("The cart", "Study five carts", "Say ok.")
await agent("The cart", "Design the cart page", "Say ok.")
await agent("The cart", "Review the cart page", "Say ok.")
await agent("An order page", "Draw a better order page", script("sleep 3000"))
await agent("Pair a phone", "Try the phone at the counter", script("sleep 3000"))
await agent("Trial of the shop", "Build and walk the trial", script("sleep 3000"))
await agent("The cart", "Write the cart page", script("sleep 3000"))
await agent("Pictures with", "Send pictures and choose sizes", "Say ok.")
await agent("Which parts", "List the parts", "Please break here.")
await Bun.sleep(20_000)
for (const title of ["Study five carts", "Design the cart page"]) await v("archive", ids[title]!).catch((e) => console.log("archive", e.message))
await v("stop", ids["Review the cart page"]!).catch((e) => console.log("stop", e.message))
for (const s of JSON.parse(await v("ls", "--stopped")).data) console.log(s.title, s.state, s.needs, s.execution?.outcome)
await fs.writeFile("/tmp/issues-numbers.json", JSON.stringify(Object.fromEntries(number)))
await Bun.write("/tmp/issues-world.pid", String(process.pid))
console.log("WORLD DONE")
setInterval(() => {}, 1e9)
