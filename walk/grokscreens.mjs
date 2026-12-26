import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const h = "grok"
const repo = path.join(HOME, "Projects", h, "shop")
const sh = async (argv, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return out + err
}
const clean = (s) => s.replace(/https?:\/\/[^\s│]+/g, (u) => "https://login.example/" + "x".repeat(Math.max(0, u.length - 22))).replace(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/g, "ABCD-1234").replace(/\b[A-Za-z0-9_-]{32,}\b/g, (m) => "x".repeat(m.length))
fs.mkdirSync("/tmp/out/screens", { recursive: true })
let n = 0
let t
const shot = async (name) => {
  const screen = clean(await sh(["hc", "read", t]))
  let status = "?"
  try { const got = JSON.parse(await sh(["hc", "get", t, "--json"])); status = JSON.stringify((got.terminal ?? got).status) } catch (e) { status = String(e).slice(0, 80) }
  const file = String(++n).padStart(2, "0") + "-" + name.replace(/[^a-z0-9]+/gi, "-") + ".txt"
  fs.writeFileSync("/tmp/out/screens/" + file, screen)
  say("SHOT", file, "| hc", clean(status))
  console.log(screen.split("\n").filter((l) => l.trim()).slice(-34).map((l) => "    " + l.slice(0, 210)).join("\n"))
}
const keys = async (...k) => { for (const one of k) { const out = await sh(["hc", "keys", t, one]); if (/error|unknown/i.test(out)) say("keys", one, out.slice(0, 160)); await Bun.sleep(150) } }
const word = (w) => keys(...w.split("").map((c) => (c === "/" ? "/" : c)))
const type = async (text) => { const out = await sh(["hc", "send", "--force", t, text]); say("typed", text, out.trim().slice(0, 120)) }
const open = async (first) => {
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", first], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened)?.[0]
  t = /\bt\d+\b/.exec(await sh(["vibest", "api", "session.get", "--session-id", id]))?.[0]
  say("=====", first, id, t)
  return id
}
const narrow = async () => { say("narrow", (await sh(["script", "-qec", "stty cols 90 rows 34; timeout 4 hc attach " + t, "/dev/null"])).length) }

let id = await open("Fail with a wrong key, please.")
await Bun.sleep(9000)
await shot("after 401, empty box")
await keys("/"); await Bun.sleep(1200)
await shot("after 401, a slash typed, the list of commands")
await keys("backspace"); await Bun.sleep(800)
await shot("after 401, the slash taken back")
await word("half"); await Bun.sleep(800)
await shot("after 401, a draft in the box")
await keys("ctrl+a", "ctrl+k"); await Bun.sleep(800)
await shot("after 401, the draft taken back")
await type("/login"); await Bun.sleep(1200)
await shot("login, after 1 s"); await Bun.sleep(5000)
await shot("login, after 6 s")
for (const down of [1, 2, 3]) { await keys("down"); await Bun.sleep(600); await shot("login, " + down + " down") }
await keys("esc"); await Bun.sleep(1500)
await shot("login, after esc")
for (const at of [0, 1, 2, 3]) {
  await keys("esc"); await Bun.sleep(600)
  await keys("ctrl+a", "ctrl+k")
  await type("/login"); await Bun.sleep(2500)
  await shot("login again " + at)
  for (let i = 0; i < at; i++) { await keys("down"); await Bun.sleep(200) }
  await keys("enter"); await Bun.sleep(2000)
  await shot("login, choice " + at + " after 2 s"); await Bun.sleep(6000)
  await shot("login, choice " + at + " after 8 s")
  await keys("esc"); await Bun.sleep(1500)
  await shot("login, choice " + at + " after esc")
}
for (const command of ["/model", "/resume", "/settings", "/logout"]) {
  await keys("esc"); await Bun.sleep(500)
  await keys("ctrl+a", "ctrl+k")
  if (command === "/logout") { await word("/logout"); await Bun.sleep(900); await shot("the word /logout, not sent"); continue }
  await type(command); await Bun.sleep(2500)
  await shot("dialog of " + command)
}
await keys("ctrl+a", "ctrl+k"); await sh(["vibest", "stop", id])

id = await open("Fail with a wrong key, please.")
await Bun.sleep(9000)
await narrow(); await Bun.sleep(1500)
await shot("90 columns, after 401, empty box")
await type("/login"); await Bun.sleep(4000)
await shot("90 columns, login")
await keys("enter"); await Bun.sleep(4000)
await shot("90 columns, login, first choice")
await sh(["vibest", "stop", id])

fs.mkdirSync(repo + "/.claude", { recursive: true })
fs.writeFileSync(repo + "/.claude/settings.json", JSON.stringify({ permissions: { ask: ["Bash(echo:*)", "Bash"] } }))
fs.mkdirSync(HOME + "/.claude", { recursive: true })
const mine = JSON.parse(fs.readFileSync(HOME + "/.claude/settings.json", "utf8").toString() || "{}")
fs.writeFileSync(HOME + "/.claude/settings.json", JSON.stringify({ ...mine, permissions: { ask: ["Bash(echo:*)", "Bash"] } }))
id = await open("Fail after a step, please.")
await Bun.sleep(9000)
await shot("permission question")
await narrow(); await Bun.sleep(1500)
await shot("90 columns, permission question")
await keys("esc"); await Bun.sleep(1500)
await shot("permission question, after esc")
await sh(["vibest", "stop", id])

id = await open("Ask me about one wait, please.")
await Bun.sleep(9000)
await shot("question of the agent")
await sh(["vibest", "stop", id])
id = await open("Watch the server, please.")
await Bun.sleep(12000)
await shot("working")
await sh(["vibest", "stop", id])
id = await open("Say hello, please.")
await Bun.sleep(9000)
await shot("after an ordinary turn")
await sh(["vibest", "stop", id])
say("END")
process.exit(0)
