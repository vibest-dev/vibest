// Act 4: a very long conversation of Claude Code with a large picture in its newest messages, opened in the browser from
// "vibest web", scrolled back twice; on 0.0.7 (vibestd is stopped at $LIMIT GB, 6 unless said) and on 0.0.8.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { chromium } from "playwright-core"
import { grow } from "./big.mjs"
import { check, cmd, end, firstStart, heard, HOME, install, json, mainOf, MAC, offer, OUT, say, settled, sleep, terminal, title } from "./lib.mjs"

const shop = HOME + "/shop"
const LIMIT = Number(process.env.LIMIT ?? 6) * 1024
const SIZES = (process.env.SIZES || "1100 2200").split(" ").map(Number)
const NEWEST = "Your garden is full of colours."
const table = []

const memory = (pid) => {
  if (MAC) { try { return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" })) / 1024 } catch { return 0 } }
  try { return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync("/proc/" + pid + "/status", "utf8"))?.[1] ?? 0) / 1024 } catch { return 0 }
}

// vibestd starts anew for every measurement; the agent keeps running, so the browser lists it.
let starts = 0
const startAnew = async () => {
  const window = terminal("restart-" + ++starts, shop)
  await window.type("vibest server restart")
  await window.through([[/Restart \d+ agents?\?/, "n", "Enter"], [/\[Y\/n\]/, "Enter"]], /No agent was restarted|No agent is running/, 60000)
  window.close()
}

const look = async (version, megabytes) => {
  const name = version + "-" + megabytes
  title("act 4: " + version + " opens the conversation of " + megabytes + " MB")
  await startAnew()
  cmd("vibest --version", { cwd: shop })
  await sleep(4000)
  const pid = json("vibest status", { cwd: shop })?.server?.pid
  let peak = 0, stopped = false
  const watch = setInterval(() => {
    const now = memory(pid)
    peak = Math.max(peak, now)
    if (now > LIMIT && !stopped) { stopped = true; say("vibestd is over the limit: " + Math.round(now) + " MB, it is stopped now"); process.kill(pid, "SIGKILL") }
  }, 100)
  const mb = () => Math.round(memory(pid)) + " MB"
  const row = { version, size: megabytes + " MB", before: mb() }
  table.push(row)
  const step = async (what, act) => {
    peak = memory(pid)
    const from = Date.now()
    const ok = await act().then(() => true, (e) => { say(what + ": " + String(e).split("\n")[0]); return false })
    row[what] = (ok ? ((Date.now() - from) / 1000).toFixed(1) + " s" : stopped ? "stopped after " + ((Date.now() - from) / 1000).toFixed(1) + " s" : "NOT within " + Math.round((Date.now() - from) / 1000) + " s") + ", at most " + Math.round(peak) + " MB"
    say(what + ": " + row[what])
    return ok
  }
  const link = cmd("vibest web --no-open", { cwd: shop }).stdout.trim()
  const browser = await chromium.launch({ channel: "chrome" })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const answers = []
  page.on("response", async (r) => {
    if (!/transcript/.test(r.url())) return
    const size = await r.body().then((b) => b.length, () => -1)
    answers.push({ asked: new URL(r.url()).search.slice(0, 120), status: r.status(), bytes: size, ms: Math.round(r.request().timing().responseEnd) })
  })
  const shot = (label) => page.screenshot({ path: path.join(OUT, "web-" + name + "-" + label + ".png") }).then(() => say("[picture web-" + name + "-" + label + "]"))
  try {
    await page.goto(link)
    await page.getByText("shop", { exact: true }).first().waitFor({ timeout: 30000 })
    await shot("1-home")
    await page.getByText("shop", { exact: true }).first().click()
    await sleep(1500)
    await shot("2-project")
    const agents = page.getByRole("tab", { name: /agents/i }).or(page.getByRole("link", { name: /agents/i })).first()
    if (await agents.isVisible().catch(() => false)) await agents.click()
    await sleep(1000)
    const id = mainOf(shop).sessionId, agent = page.locator('a[href*="' + id + '"]').first()
    await agent.waitFor({ timeout: 10000 })
    const seen = await step("first messages", async () => { await agent.click(); await page.getByText(megabytes === 0 ? "Rows of flowers in many colours." : NEWEST).last().waitFor({ timeout: 180000 }) })
    await sleep(1500)
    await shot("3-conversation")
    if (seen && megabytes > 0) {
      for (const n of [1, 2]) {
        const count = () => page.evaluate(() => Math.max(...[...document.querySelectorAll("*")].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.scrollHeight)))
        const height = await count()
        await step("scroll back " + n, async () => {
          await page.mouse.move(640, 450)
          const until = Date.now() + 120000
          while (await count() <= height) { await page.mouse.wheel(0, -4000); await sleep(100); if (stopped || Date.now() > until) throw new Error("nothing older came") }
        })
        await sleep(1500)
        await shot("4-back-" + n)
      }
    }
  } catch (error) { check(name + " in the browser", false, error) ; await shot("wrong").catch(() => {}) }
  await browser.close()
  await sleep(3000)
  row.after = stopped ? "stopped" : mb()
  await sleep(20000)
  row["half a minute later"] = stopped ? "stopped" : mb()
  clearInterval(watch)
  answers.forEach((a) => say("answer", JSON.stringify(a)))
  if (stopped) { cmd("vibest server start > /dev/null; vibest status | head -c 200", { cwd: shop }) }
  return { row, stopped }
}

const OLD = process.env.OLD !== "no"
title("a day with Claude Code on " + (OLD ? "0.0.7" : "0.0.8"))
install(OLD ? "0.0.7" : "0.0.8")
const one = terminal("main", shop)
await firstStart(one, "claude")
const id = mainOf(shop)?.sessionId
for (const [line, answer] of [["The Boston fern costs 12 euro. Remember it.", /Noted: the Boston fern/], ["Look at the picture garden.png.", /A garden in many colours/], ["My gardener is called Ines.", /Noted: Ines/]]) {
  await one.type(line)
  await one.wait("Claude Code answers", answer)
  await settled(id, shop)
}
one.paste(shop + "/garden.png")
await sleep(2500)
await one.type(" What is in this photo?")
await one.wait("Claude Code answers", /Rows of flowers in many colours/)
await settled(id, shop)
say("pictures sent to the model:", heard().at(-1)?.pictures)
one.shot("claude-talk")
await sleep(5000) // the last answer reaches the file a moment later
const folder = HOME + "/.claude/projects/" + shop.replace(/[^a-zA-Z0-9]/g, "-")
const file = folder + "/" + fs.readdirSync(folder).filter((n) => n.endsWith(".jsonl")).sort((a, b) => fs.statSync(folder + "/" + b).mtimeMs - fs.statSync(folder + "/" + a).mtimeMs)[0]
fs.copyFileSync(file, "/tmp/real.jsonl")
const make = (megabytes) => { fs.copyFileSync("/tmp/real.jsonl", file); say("the conversation is now", JSON.stringify(grow(file, megabytes))) }

if (OLD) {
  await look("0.0.7", 0)
  for (const size of SIZES) { make(size); await look("0.0.7", size) }
  title("vibest upgrade")
  fs.copyFileSync("/tmp/real.jsonl", file)
  offer()
  cmd("vibest upgrade --yes", { cwd: shop })
  await sleep(8000)
  cmd("vibest send " + id + " -- 'Say hello from the shed.'", { cwd: shop })
  await settled(id, shop)
  await sleep(3000)
  fs.copyFileSync(file, "/tmp/real.jsonl")
}
title("a chat with a photo in it, on 0.0.8")
const small = (await look("0.0.8", 0)).row["first messages"]
check("a chat with a photo in it opens on 0.0.8", !/NOT/.test(small), small)
for (const size of SIZES.toReversed()) {
  make(size)
  const { row, stopped } = await look("0.0.8", size)
  check("0.0.8 opens " + size + " MB and stays under 1 GB", !stopped && Object.values(row).every((v) => !/NOT|stopped/.test(v) && Number(/at most (\d+)/.exec(v)?.[1] ?? 0) < 1024), JSON.stringify(row))
}
title("all together")
table.forEach((r) => console.log(JSON.stringify(r)))
end()
