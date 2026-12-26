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

say("== 1 stop a command, then send")
await send("Watch the server."); await Bun.sleep(6000); say(await state(), "hc", await hcState()); say("   ", tail(await shot("running")))
await vibest("interrupt", id); say(await state(), "hc", await hcState()); await settle("stopped", 4000)
await send("What do we sell in our shop?"); await Bun.sleep(1500); await settle("sent-after")

say("== 2 steer a running command")
await send("Wait until the warehouse answers."); await Bun.sleep(5000); say(await state())
await send("And tell me how long it took.", "--steer"); await Bun.sleep(1500); await settle("steered")

say("== 3 stop while the model thinks")
await send("Think about the garden."); await Bun.sleep(4000); say(await state(), "hc", await hcState()); say("   ", tail(await shot("thinking")))
await vibest("interrupt", id); await settle("stopped-thinking", 4000)
await send("Then thank the warehouse."); await Bun.sleep(1500); await settle("sent-after-thinking")

say("== 4 stop with a message waiting")
await send("Watch the second server."); await Bun.sleep(5000); await send("Look at the logo."); await Bun.sleep(1000); say(await state())
await vibest("interrupt", id); await Bun.sleep(1500); await settle("waiting-delivered")

say("== 5 the person presses Esc, then the chat stops")
await send("Watch the third server."); await Bun.sleep(5000)
await hc("keys", t, "esc"); await Bun.sleep(3000); say("after Esc", await state(), "hc", await hcState())
await vibest("interrupt", id); await settle("person-esc", 4000)
await send("What do we sell?"); await Bun.sleep(1500); await settle("last")
await vibest("interrupt", id)

say("== 6 steer, let it work, steer again, stop, while the screen is read all the time")
let watching = true, before = ""
const watcher = (async () => {
  while (watching) {
    const seen = await hc("read", t)
    const lines = seen.split("\n").map((l) => l.trim()).filter(Boolean)
    const from = lines.findLastIndex((l) => /^> \S/.test(l))
    const now = lines.slice(Math.max(0, from)).filter((l) => !/^─/.test(l) && !/^[⣷⣯⣟⡿⢿⣻⣽⣾]/u.test(l)).slice(0, 6).map((l) => l.slice(0, 60)).join(" // ") + "  | lines of a stop on the screen: " + lines.filter((l) => /Interrupted ·/.test(l)).length
    if (now !== before) say("screen:", now)
    before = now
    await Bun.sleep(60)
  }
})()
await send("Watch the fourth server."); await Bun.sleep(5000)
await send("Watch the fifth server.", "--steer"); await Bun.sleep(3000); say(await state())
await send("Watch the sixth server.", "--steer"); await Bun.sleep(3000); say(await state())
await send("And tell me how long it took.", "--steer"); await Bun.sleep(1500); await settle("steered-again")
await send("Think about the garden."); await Bun.sleep(3000)
await vibest("interrupt", id)
await send("Watch the second server."); await Bun.sleep(3000)
await vibest("interrupt", id); say(await state())
await send("Then thank the warehouse."); await Bun.sleep(1500); await settle("end")
watching = false; await watcher

say("== 7 fifteen plain messages, one after the other")
for (let i = 1; i <= 15; i++) { await send("What do we sell? " + i); await Bun.sleep(1200); await settle("plain-" + i) }

const db = new Database(HOME + "/.vibest/vibest.db", { readonly: true })
for (const r of db.query("SELECT id, outcome, reply, typed FROM execution WHERE session_id = ? ORDER BY id").all(id)) say("execution", JSON.stringify(r).slice(0, 220))
for (const r of db.query("SELECT id, status, recipient_execution_id AS execution, substr(text, 1, 50) AS text FROM inbox WHERE recipient_session_id = ? ORDER BY id").all(id)) say("message", JSON.stringify(r))
await sh(["vibest", "stop", id])
say("END")
