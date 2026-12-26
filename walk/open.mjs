import fs from "node:fs"
import path from "node:path"
import { Database } from "bun:sqlite"

const HOME = process.env.HOME
const OUT = "/tmp/out/opencode"
fs.mkdirSync(OUT, { recursive: true })
const repo = path.join(HOME, "Projects/opencode/shop")
const sh = async (argv, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const hc = async (...args) => { const r = await sh(["hc", ...args]); if (r.code !== 0) say("hc", args.join(" "), r.code, r.err.slice(0, 300)); return r.out }
const terminal = async () => { try { return JSON.parse(await hc("ls", "--json")).terminals.at(-1) } catch { return undefined } }
const row = async () => JSON.parse((await sh(["vibest", "ls", "--stopped"])).out).data.find((s) => s.sessionId === id)
const tail = (seen, n = 14) => seen.split("\n").map((l) => l.trim()).filter((l) => /[a-z]/i.test(l)).slice(-n).map((l) => l.slice(0, 80)).join(" // ")
let id, t, n = 0
const dump = async (name) => {
  const seen = await hc("read", t)
  fs.writeFileSync(path.join(OUT, String(n++).padStart(2, "0") + "-" + name.replace(/\W+/g, "-") + ".txt"), seen)
  say("==", name, "hc", (await terminal())?.status, "|", tail(seen))
  const db = new Database(HOME + "/.vibest/vibest.db", { readonly: true })
  say("conversation of vibest", db.query("SELECT harness_session_id AS c FROM process WHERE session_id = ? ORDER BY id DESC LIMIT 1").get(id)?.c)
  for (const r of db.query("SELECT id, outcome, reply FROM execution WHERE session_id = ? ORDER BY id").all(id)) say("  execution", JSON.stringify(r).slice(0, 200))
  for (const r of db.query("SELECT id, status, recipient_execution_id AS execution, substr(text, 1, 40) AS text FROM inbox WHERE recipient_session_id = ? ORDER BY id").all(id)) say("  message", JSON.stringify(r))
  db.close()
  try {
    const oc = new Database(HOME + "/.local/share/opencode/opencode.db", { readonly: true })
    const has = (table) => oc.query("SELECT 1 FROM sqlite_master WHERE name = ?").get(table)
    if (n === 1) say("  tables", oc.query("SELECT group_concat(name) AS n FROM sqlite_master WHERE type = 'table'").get().n)
    if (has("session_v2")) for (const s of oc.query("SELECT * FROM session_v2 ORDER BY rowid").all()) {
      const rows = oc.query("SELECT type, data FROM session_message WHERE session_id = ? ORDER BY seq").all(s.id)
      say("  OpenCode", s.id, "model", JSON.stringify(s.model).slice(0, 90), "|", rows.map((m) => m.type + ": " + (/"text":"((?:[^"\\]|\\.)*)"/.exec(m.data)?.[1] ?? "").replaceAll("\\n", " ").slice(-34)).join(" | "))
    }
    oc.close()
  } catch (error) { say("  opencode.db", String(error).slice(0, 200)) }
}
const last = async () => (await row())?.execution?.executionId ?? 0
const send = async (text, ...flags) => { const r = await sh(["vibest", "send", ...flags, id, "--", text]); say("send", JSON.stringify(text), r.code, r.err.slice(0, 200)) }
const answered = async (before, ms = 30000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { const e = (await row())?.execution; if (e && (e.executionId ?? 0) > before && e.outcome !== null) return Bun.sleep(1500); await Bun.sleep(300) }
  say("NOT ANSWERED", JSON.stringify(await row()).slice(0, 400))
}
const turn = async (name, text) => { const before = await last(); await send(text); await answered(before); await dump(name) }
const typed = async (name, text) => { const before = await last(); await hc("send", t, text); say("typed", text); await answered(before); await dump(name) }

const opened = await sh(["vibest", "--harness", "opencode", "--runtime", "hc", "--detach"], 180000)
say("opened without a task", opened.code, (opened.out + opened.err).trim().slice(0, 300))
id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
await Bun.sleep(8000)
t = (await terminal())?.address
await dump("1 empty terminal")
await turn("2 first message from outside", "What do we sell?")
await turn("3 second message", "Look at the logo.")
await hc("send", t, "/new"); await Bun.sleep(3000); await dump("4 after new")
await turn("5 message after new", "Then thank the warehouse.")
await typed("6 typed in the same", "What do we sell in our shop?")
await hc("send", t, "/new"); await Bun.sleep(3000)
await typed("7 new and typed", "What do we sell?")
await turn("8 message after typed", "Look at the logo.")
let before = await last()
await send("Wait until the warehouse answers."); await Bun.sleep(5000)
await hc("send", t, "/new"); await Bun.sleep(2000); await dump("9 new while it works")
await answered(before); before = await last()
await send("Then thank the warehouse."); await answered(before); await dump("10 message after that")
await hc("send", t, "/sessions"); await Bun.sleep(2000); await hc("keys", t, "down"); await Bun.sleep(500); await dump("11 list of conversations")
await hc("keys", t, "enter"); await Bun.sleep(2500); await dump("12 another opened")
await turn("13 message to the opened one", "What do we sell in our shop?")
say("stop", (await sh(["vibest", "stop", id])).code); await Bun.sleep(2000)
before = await last()
await send("Look at the logo."); await Bun.sleep(1000)
await answered(before, 60000); t = (await terminal())?.address
await dump("14 stopped and sent")
await turn("15 after the resume", "Then thank the warehouse.")
const again = await sh(["vibest", "--harness", "opencode", "--runtime", "hc", "--detach"], 180000)
id = /ses_[0-9A-Za-z]{26}/.exec(again.out + again.err)?.[0]
await send("What do we sell?"); await answered(0, 40000); t = (await terminal())?.address
await dump("16 message at once after a start without a task")
await hc("send", t, "/new"); await Bun.sleep(3000)
await hc("send", t, "!git status --short"); await Bun.sleep(3000)
await turn("17 message after a shell command in a new one", "Look at the logo.")
say("END")
