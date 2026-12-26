import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const unix = path.join(HOME, ".vibest", "vibest.sock")
const { protocol } = await (await fetch("http://localhost/api/server/ping", { unix })).json()
const call = async (method, url, body) => {
  const r = await fetch("http://localhost" + url, { unix, method, headers: { "vibest-protocol": String(protocol), ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) })
  const text = await r.text()
  return r.ok ? (text === "" ? {} : JSON.parse(text)) : { error: r.status + " " + text.slice(0, 300) }
}
const kit = (h) => {
  const repo = path.join(HOME, "Projects", h, "shop")
  const sh = async (argv, ms = 90000) => {
    const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return out + err
  }
  const hc = (...args) => sh(["hc", ...args])
  const open = async (first) => {
    const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", first], 180000)
    const id = /ses_[0-9A-Za-z]{26}/.exec(opened)?.[0]
    if (!id) { say(h, "not opened", opened.slice(0, 600)); return }
    const got = JSON.parse(await sh(["vibest", "api", "session.get", "--session-id", id]))
    const t = JSON.stringify((got.session ?? got).terminal ?? got).match(/"(?:id|target|address)":"([a-z0-9]+)"/)?.[1]
    if (!globalThis.told) say("terminal", JSON.stringify((got.session ?? got).terminal), t); globalThis.told = true
    say("=====", h, first, id, t)
    const hcStatus = async () => { try { const got = JSON.parse(await hc("get", t, "--json")); return JSON.stringify((got.terminal ?? got).status) } catch (e) { return String(e).slice(0, 80) } }
    const row = async () => { const all = await call("GET", "/api/session/status"); return (all.statuses ?? all.data ?? all)[id] ?? { status: JSON.stringify(all).slice(0, 80) } }
    const tail = async (n = 14) => (await hc("read", t)).split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()).slice(-n).map((l) => "      " + l.replace(/─{5,}/g, "──").replace(/ {12,}/g, "   ").slice(0, 170)).join("\n")
    const state = async () => { const [{ session = {} }, r, seen] = await Promise.all([call("GET", "/api/session/" + id), row(), hcStatus()]); return { text: "vibest " + session.state + " status " + r.status + " needs " + session.needs + " execution " + session.execution?.executionId + " " + session.execution?.outcome + " | hc " + seen, session } }
    const look = async (when, screen = true) => { const s = await state(); say(when, "|", s.text); if (screen) console.log(await tail()); return s.session }
    const watch = async (ms) => { const end = Date.now() + ms; let last; while (Date.now() < end) { const now = (await state()).text; if (now !== last) say("   ", (last = now)); await Bun.sleep(200) } }
    const until = async (test, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const s = await state(); if (test(s)) return s; await Bun.sleep(300) } return state() }
    return { id, t, hc, sh, look, watch, until, state, keys: (...k) => hc("keys", t, ...k), stop: () => sh(["vibest", "stop", id]), interrupt: async () => { const at = Date.now(); const r = await call("POST", "/api/session/" + id + "/interrupt", {}); say("STOP ->", JSON.stringify(r).slice(0, 260), (Date.now() - at) + " ms") }, send: (text) => call("POST", "/api/session/" + id + "/send", { text }) }
  }
  return { open, hc, repo }
}
const setUpAgy = async () => {
  const { hc, repo } = kit("agy")
  await hc("run", "--bg", "--keep", "--name", "agy0")
  await hc("send", "agy0", "cd " + repo + " && agy")
  for (let n = 0; n < 14; n++) {
    await Bun.sleep(3500)
    const seen = await hc("read", "agy0")
    if (/\? for shortcuts/i.test(seen)) break
    await hc("keys", "agy0", /enter Toggle/i.test(seen) ? "down" : />\s+Previous/.test(seen) ? "right" : "enter")
  }
  await hc("send", "--force", "agy0", "/exit")
  await Bun.sleep(2000)
}
const asks = (s) => /"state":"blocked"/.test(s.text)
const stops = async (h, first) => {
  const s = await kit(h).open(first)
  if (!s) return
  await s.until(asks, 40000); await Bun.sleep(1200)
  await s.look("asks")
  const watching = s.watch(14000)
  await s.interrupt()
  await s.look("after the first stop")
  await watching
  let now = await s.look("later")
  for (let n = 2; n <= 4 && now.execution?.outcome === null; n++) {
    await s.interrupt()
    now = await s.look("after stop " + n)
    await Bun.sleep(1500)
    now = await s.look("later", false)
  }
  say("RESULT", h, first, "| ended", now.execution?.outcome)
  await s.send("Say hello, please.")
  await Bun.sleep(9000)
  now = await s.look("after a message")
  say("RESULT", h, first, "| next message", now.execution?.executionId, now.execution?.outcome, now.execution?.summary)
  await s.stop()
}
const presses = async (h, first, keys, gap) => {
  const s = await kit(h).open(first)
  if (!s) return
  await s.until(asks, 40000); await Bun.sleep(1200)
  for (const [n, key] of keys.entries()) {
    say("KEY", key, "after", gap, "ms"); await s.keys(key); await Bun.sleep(gap)
    if (gap > 500) await s.look("after key " + (n + 1))
  }
  await Bun.sleep(2500)
  const now = await s.look("after all keys")
  say("RESULT", h, first, "| keys", keys.join(" "), "gap", gap, "| ended", now.execution?.outcome, now.state)
  await s.stop()
}
const fails = async (h, first) => {
  const s = await kit(h).open("Say hello, please.")
  if (!s) return
  await s.until((x) => x.session.execution?.outcome, 40000); await Bun.sleep(1500)
  await s.look("after a good turn", false)
  await s.send(first)
  await Bun.sleep(3000)
  await s.until((x) => x.session.execution?.executionId === 2 && x.session.execution?.outcome, 60000); await Bun.sleep(2000)
  let now = await s.look("after a failed turn")
  const before = (await s.state()).text
  say("mark-seen", JSON.stringify(await call("POST", "/api/session/" + s.id + "/mark-seen", {})).slice(0, 120))
  await Bun.sleep(1500)
  now = await s.look("after somebody looked", false)
  const looked = (await s.state()).text
  await s.send("Say hello, please.")
  await s.until((x) => x.session.execution?.executionId === 3 && x.session.execution?.outcome, 40000); await Bun.sleep(1500)
  say("RESULT", h, first, "| before", before, "| looked", looked, "| next turn", (await s.state()).text)
  await s.stop()
}
const step = async (f, ...a) => { try { await f(...a) } catch (error) { say("FAILED", a.join(" "), error?.stack) } }
await setUpAgy()
const all = process.argv.slice(2)
if (all.includes("grok")) {
  for (const at of [kit("grok").repo + "/.claude", HOME + "/.claude"]) {
    fs.mkdirSync(at, { recursive: true })
    const f = at + "/settings.json"
    const mine = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {}
    if (at === kit("grok").repo + "/.claude") fs.writeFileSync(f, JSON.stringify({ ...mine, permissions: { ask: ["Bash(echo:*)"] } }))
  }
}
for (const h of all.filter((h) => h === "grok" || h === "agy")) {
  await step(stops, h, "Ask me first, then watch.")
  await step(stops, h, "Ask me first, then tell.")
  await step(stops, h, "Ask me both, then watch.")
  await step(stops, h, "Ask me two times.")
}
if (all.includes("grok")) await step(stops, "grok", "Ask for leave, then watch.")
if (process.env.NOFAILS !== "1") for (const h of all) for (const first of ["Fail with a wrong key, please.", "Fail with a bad request, please."]) await step(fails, h, first)
say("END")
process.exit(0)
