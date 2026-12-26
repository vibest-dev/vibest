import fs from "node:fs"
import path from "node:path"
import { Database } from "bun:sqlite"

const HOME = process.env.HOME
const OUT = "/tmp/out/agy"
fs.mkdirSync(OUT, { recursive: true })
let repo = path.join(HOME, "Projects/agy/shop")
const sh = async (argv, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const hc = async (...args) => (await sh(["hc", ...args])).out
const tail = (seen, n = 9) => seen.split("\n").map((l) => l.trim()).filter(Boolean).slice(-n).map((l) => l.replace(/─{5,}/g, "──").slice(0, 90)).join(" // ")
const terminal = async () => { try { return JSON.parse(await hc("ls", "--json")).terminals.at(-1) } catch { return undefined } }

say("the first start of agy on this machine, by vibest")
let opened
let opening = sh(["vibest", "--harness", "agy", "--runtime", "hc", "--detach", "--", "Read the project"], 180000).then((r) => { opened = r; say("vibest returned", r.code, (r.out + r.err).trim().slice(0, 300)) })
let t
for (let n = 0; n < 40 && !t; n++) { await Bun.sleep(500); t = (await terminal())?.address }
say("terminal", t)
for (let n = 0; n < 16; n++) {
  await Bun.sleep(3500)
  const seen = await hc("read", t)
  say("page", n, (await terminal())?.status, tail(seen))
  fs.writeFileSync(path.join(OUT, "page-" + String(n).padStart(2, "0") + ".txt"), seen)
  if (/\? for shortcuts|esc to cancel/i.test(seen)) break
  await hc("keys", t, /enter Toggle/i.test(seen) ? "down" : />\s+Previous/.test(seen) ? "right" : "enter")
}
await opening
let id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
const dump = async (name) => {
  const db = new Database(HOME + "/.vibest/vibest.db", { readonly: true })
  say("==", name, "hc", (await terminal())?.status, tail(await hc("read", t), 6))
  for (const r of db.query("SELECT id, outcome, reply, typed FROM execution WHERE session_id = ? ORDER BY id").all(id)) say("execution", JSON.stringify(r).slice(0, 260))
  for (const r of db.query("SELECT id, status, recipient_execution_id AS execution, substr(text, 1, 50) AS text FROM inbox WHERE recipient_session_id = ? ORDER BY id").all(id)) say("message", JSON.stringify(r))
  const page = JSON.parse((await sh(["vibest", "api", "experimental.session.transcript", "--session-id", id])).out)
  say("conversation", JSON.stringify({ messages: page.messages?.map((m) => [m.role, m.metadata.executionId, m.metadata.delivered?.length, m.parts.map((p) => (p.text ?? p.type).slice(0, 40)).join(" | ")]), waiting: page.waiting?.map((w) => w.text) }))
  say("ls", JSON.stringify(JSON.parse((await sh(["vibest", "ls", "--stopped"])).out).data.find((s) => s.sessionId === id)).slice(0, 700))
  db.close()
}
await Bun.sleep(5000); await dump("answered")
await Bun.sleep(12000); await dump("12 s later")
for (const text of ["What do we sell?", "What do we sell in our shop?"]) {
  say("send", (await sh(["vibest", "send", id, "--", text])).code)
  await Bun.sleep(8000); await dump("after: " + text)
}
say("== a new folder, whose question stays open for 75 s")
repo = path.join(HOME, "Projects/agy/garden")
fs.mkdirSync(repo, { recursive: true })
for (const argv of [["git", "init", "-q", "-b", "main"], ["git", "config", "user.name", "Sam Fern"], ["git", "config", "user.email", "sam@fernway.example"], ["git", "commit", "-q", "--allow-empty", "-m", "Start garden"], ["vibest", "project", "add"]]) await sh(argv)
const old = t
opened = await sh(["vibest", "--harness", "agy", "--runtime", "hc", "--detach", "--", "Read the garden"], 180000)
say("vibest returned", opened.code, (opened.out + opened.err).trim().slice(0, 300))
id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
await Bun.sleep(3000)
t = (await terminal())?.address
say("terminal", t, "before", old, (await terminal())?.status, tail(await hc("read", t)))
await Bun.sleep(72000); await dump("the question still open")
await hc("keys", t, "enter")
await Bun.sleep(9000); await dump("answered after 75 s")
for (const text of ["What do we sell?", "What do we sell in our shop?"]) {
  say("send", (await sh(["vibest", "send", id, "--", text])).code)
  await Bun.sleep(8000); await dump("after: " + text)
}
say("END")
