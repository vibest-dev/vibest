import fs from "node:fs"
import path from "node:path"
import { Database } from "bun:sqlite"

const HOME = process.env.HOME
const OUT = "/tmp/out/agy"
fs.mkdirSync(OUT, { recursive: true })
const repo = path.join(HOME, "Projects/agy/shop")
const sh = async (argv, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const hc = async (...args) => (await sh(["hc", ...args])).out

say("hc run", (await hc("run", "--bg", "--keep", "--name", "agy0")).slice(0, 200))
await hc("send", "agy0", "cd " + repo + " && agy")
for (let n = 0; n < 14; n++) {
  await Bun.sleep(3500)
  const seen = await hc("read", "agy0")
  if (/\? for shortcuts/i.test(seen)) break
  await hc("keys", "agy0", /enter Toggle/i.test(seen) ? "down" : />\s+Previous/.test(seen) ? "right" : "enter")
}
await hc("send", "--force", "agy0", "/exit")
await Bun.sleep(2000)

const opened = await sh(["vibest", "--harness", "agy", "--runtime", "hc", "--detach", "--", "What do we sell?"], 180000)
const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
say("opened", id, opened.code, opened.err.slice(0, 300))
await Bun.sleep(3000)
const one = JSON.parse((await sh(["vibest", "api", "session.get", "--session-id", id])).out)
const t = /\bt\d+\b/.exec(JSON.stringify(one))?.[0]
say("terminal", t)

const row = async () => JSON.parse((await sh(["vibest", "ls", "--stopped"])).out).data.find((s) => s.sessionId === id)
const state = async () => { const s = await row(); return JSON.stringify({ status: s.status, execution: s.execution && { id: s.execution.executionId, outcome: s.execution.outcome, summary: s.execution.summary } }) }
const hcState = async () => { try { const x = JSON.parse(await hc("ls", "--json")).terminals.find((y) => y.address === t); return x.status + "/" + x.turn } catch { return "?" } }
let n = 0
const shot = async (name) => { const seen = await hc("read", t); fs.writeFileSync(path.join(OUT, String(++n).padStart(2, "0") + "-" + name + ".txt"), seen); return seen }
const tail = (seen) => seen.split("\n").map((l) => l.trim()).filter(Boolean).slice(-7).map((l) => l.replace(/─{5,}/g, "──").slice(0, 80)).join(" // ")
const vibest = async (...argv) => { const at = Date.now(); const r = await sh(["vibest", ...argv]); say("vibest", argv.join(" ").replace(id, "ID"), "->", r.code, (r.out + r.err).trim().slice(0, 260), (Date.now() - at) + " ms") }
const send = (text, ...flags) => vibest("send", ...flags, id, "--", text)
const settle = async (name, ms = 30000) => {
  const end = Date.now() + ms
  let calm = 0
  while (Date.now() < end && calm < 5) { calm = (await row())?.execution?.outcome === null ? 0 : calm + 1; await Bun.sleep(400) }
  say(name, await state(), "hc", await hcState()); say("   ", tail(await shot(name)))
}

await settle("first")

const streamed = () => { try { return fs.readFileSync("/tmp/out/stream.log", "utf8").trim().split("\n").map((l) => JSON.parse(l)) } catch { return [] } }
const days = (text) => (text.match(/Day \d+/g) ?? []).at(-1) ?? "none"
const page = async () => JSON.parse((await sh(["vibest", "api", "experimental.session.transcript", "--session-id", id, "--limit", "100"])).out)
const watch = async (name, seconds) => {
  let before = ""
  const began = Date.now()
  while (Date.now() - began < seconds * 1000) {
    const seen = await hc("read", t)
    const now = JSON.stringify({ screen: days(seen.split(/^> \S/m).at(-1)), interrupted: /⎿\s+Interrupted ·/.test(seen), generating: /Generating|esc to cancel/i.test(seen), hc: await hcState(), state: await state(), stream: streamed().at(-1) })
    if (now !== before) say(name, "+" + ((Date.now() - began) / 1000).toFixed(1) + "s", now)
    before = now
    await Bun.sleep(400)
  }
}
let at = 0
for (const [place, ms] of [["lake", 2000], ["forest", 10000], ["river", 28000]]) {
  say("== stop the story of the " + place + " after " + ms + " ms")
  await send("Tell the story of the " + place + ".")
  while (!streamed().some((l) => l.story === place)) await Bun.sleep(50)
  await Bun.sleep(ms)
  say("before", days(await hc("read", t)), await state(), "hc", await hcState())
  await vibest("interrupt", id)
  await watch(place, 21)
  await shot("after-" + place)
  const { messages, turns } = await page()
  const last = messages.findLast((m) => m.role === "assistant")
  say("conversation", days(last.parts.map((p) => p.text ?? "").join("")), JSON.stringify(turns.at(-1)))
  say("stream", JSON.stringify(streamed().filter((l) => l.story === place)))
  if (++at < 3) { await send(at === 1 ? "Then thank the warehouse." : "What do we sell?"); await Bun.sleep(1500); await settle("sent-after-" + place) }
}
say("== a command in the background, then a message")
await send("Open the shop."); await Bun.sleep(1500); await settle("opened", 40000)
await send("Is it open?"); await watch("background", 15); await shot("background")
await send("Who is there?", "--steer"); await watch("background-steer", 15); await shot("background-steer")
await watch("until its end", 90)
const db = new Database(HOME + "/.vibest/vibest.db", { readonly: true })
const clock = (n) => n && new Date(n).toISOString().slice(11, 23)
for (const r of db.query("SELECT * FROM execution WHERE session_id = ? ORDER BY id").all(id)) say("execution", r.id, clock(r.allocated_at), clock(r.ended_at), r.outcome, JSON.stringify((r.reply ?? "").slice(-50)))
for (const r of db.query("SELECT * FROM inbox WHERE recipient_session_id = ? ORDER BY id").all(id)) say("message", r.id, r.delivery, r.status, r.recipient_execution_id, clock(r.enqueued_at), r.text.slice(0, 50))
fs.writeFileSync("/tmp/out/agy/page.json", JSON.stringify(await page(), null, 1))
await sh(["vibest", "stop", id])
say("END")
