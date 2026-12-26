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
const attach = (cols, rows) => {
  const p = Bun.spawn(["script", "-qfec", "stty cols " + cols + " rows " + rows + "; exec hc attach " + t, "/dev/null"], { cwd: repo, stdin: "pipe", stdout: "ignore", stderr: "ignore" })
  return { click: async (words) => {
    const lines = (await sh(["hc", "read", t])).replace(/\n+$/, "").split("\n")
    const row = lines.findLastIndex((l) => l.includes(words))
    if (row < 0) return say("no words to click", words)
    const col = [...lines[row].slice(0, lines[row].indexOf(words))].length + 3
    say("click", words, col, row + 1, "of", lines.length)
    p.stdin.write("\x1b[<0;" + col + ";" + (row + 1) + "M\x1b[<0;" + col + ";" + (row + 1) + "m"); p.stdin.flush()
  }, end: () => p.kill() }
}


let id = await open("Fail with a wrong key, please.")
await Bun.sleep(9000)
for (const [cols, rows] of [[120, 36], [80, 24], [60, 24]]) {
  const a = attach(cols, rows)
  await Bun.sleep(3000)
  await shot(cols + " columns, after 401, empty box")
  await word("half"); await Bun.sleep(800)
  await shot(cols + " columns, after 401, a draft")
  await keys("ctrl+a", "ctrl+k"); await Bun.sleep(500)
  a.end(); await Bun.sleep(1000)
}
const a = attach(120, 36)
await Bun.sleep(2000)
await type("/login"); await Bun.sleep(4000)
await shot("login at 120 columns")
await a.click("Show full URL"); await Bun.sleep(2500)
await shot("login, the full URL")
await a.click("Click to copy"); await Bun.sleep(1500)
await shot("login, copied")
await keys("esc"); await Bun.sleep(1500)
await shot("login, after esc")
await type("/logout"); await Bun.sleep(4000)
await shot("logged out")
for (const one of ["down", "down", "enter"]) { await keys(one); await Bun.sleep(2500); await shot("logged out, " + one) }
await keys("esc"); await Bun.sleep(1500)
await shot("logged out, esc")
await keys("up"); await keys("enter"); await Bun.sleep(3000)
await shot("logged out, up, enter")
a.end()
await sh(["vibest", "stop", id])
say("END")
process.exit(0)
