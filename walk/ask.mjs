import fs from "node:fs"
import path from "node:path"

const OUT = "/tmp/out/agy"
const repo = path.join(process.env.HOME, "Projects/agy/shop")
fs.mkdirSync(OUT, { recursive: true })
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const sh = async (argv, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const json = async (...argv) => {
  const r = await sh(argv)
  try { return JSON.parse(r.out) } catch { say("NOT JSON", argv.join(" "), r.code, r.err.slice(0, 400), r.out.slice(0, 200)) }
}
const hc = async (...args) => (await sh(["hc", ...args])).out
const trim = (s) => s.split("\n").map((l) => l.trimEnd()).filter(Boolean).slice(-22).join("\n")

const onboard = async () => {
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

const status = async (id, t) => {
  const s = (await json("vibest", "api", "session.get", "--session-id", id))?.session
  const requests = (await json("vibest", "api", "experimental.session.requestList", "--session-id", id))?.data
  const term = JSON.parse(await hc("ls")).terminals.find((each) => each.address === t)
  return { state: s?.state, needs: s?.needs, execution: s?.execution?.executionId, outcome: s?.execution?.outcome, requests: requests?.length, hc: term?.status }
}

const start = async (text) => {
  const opened = await sh(["vibest", "--harness", "agy", "--runtime", "hc", "--detach", "--", text], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  await Bun.sleep(1000)
  const one = await json("vibest", "api", "session.get", "--session-id", id)
  const t = one.session.terminal.target.address
  let last = ""
  let on = true
  const watching = (async () => {
    while (on) {
      const now = JSON.stringify(await status(id, t))
      if (now !== last) say("STATUS", now)
      last = now
      await Bun.sleep(150)
    }
  })()
  const lines = async (label) => {
    const read = await json("vibest", "api", "session.read", "--session-id", id, "--lines", "40")
    const text = read?.text ?? read?.screen ?? JSON.stringify(read)
    say("LINES", label, "\n" + trim(String(text)))
    return String(text)
  }
  const wait = async (what, check, ms = 25000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await check()) return true
      await Bun.sleep(400)
    }
    say("NOT SEEN:", what)
    return false
  }
  return {
    id, t, lines, wait, watching,
    status: () => status(id, t),
    end: async () => { on = false; await watching; await sh(["vibest", "stop", id]) },
    keys: (...names) => hc("keys", t, ...names),
    type: (text) => hc("send", "--force", t, text),
    waits: (what) => wait(what + ": the session says it waits", async () => (await status(id, t)).needs === "answer"),
    rests: async (what) => wait(what + ": the turn ended", async () => { const s = await status(id, t); return s.outcome !== null && s.needs !== "answer" }),
  }
}

const turn = async (s, key, answer) => {
  say("=====", key)
  if (key !== "first") await sh(["vibest", "send", s.id, "--", key])
  const waited = await s.waits(key)
  await s.lines(key + " asked")
  if (!waited) await Bun.sleep(1000)
  await answer()
  const rested = await s.rests(key)
  await s.lines(key + " answered")
  say("RESULT", key, "waited", waited, "rested", rested, JSON.stringify(await s.status()))
}

const model = () => trim(fs.readFileSync("/tmp/out/model.log", "utf8")).split("\n").at(-1)?.slice(0, 700)

const main = async () => {
  await onboard()
  say("help", (await sh(["agy", "--help"])).out.slice(0, 5000))
  const s = await start("ask-one")
  await turn(s, "first", () => s.keys("down", "enter"))
  say("MODEL", model())
  await turn(s, "ask-two", async () => { await s.keys("enter"); await Bun.sleep(800); await s.lines("second question"); await s.keys("space", "down", "space", "enter"); await Bun.sleep(800); await s.lines("after the second"); if ((await s.status()).needs === "answer") await s.keys("enter") })
  say("MODEL", model())
  await turn(s, "ask-own", async () => { await s.keys("down", "down"); await Bun.sleep(500); await s.lines("own words"); await s.type("Green like a leaf") })
  say("MODEL", model())
  await turn(s, "ask-esc", () => s.keys("esc"))
  say("MODEL", model())
  await turn(s, "ask-mail", async () => { await sh(["vibest", "send", s.id, "--", "a message while it asks"]); await Bun.sleep(3000); await s.lines("mail while it asks"); await s.keys("enter") })
  say("MODEL", model())
  await Bun.sleep(4000)
  await s.lines("after the mail")
  await turn(s, "run-plain", async () => {})
  await turn(s, "run-rule", () => s.keys("enter"))
  say("MODEL", model())
  await turn(s, "plan-review", async () => { await Bun.sleep(1500) })
  await s.lines("plan")
  for (let n = 0; n < 4; n++) { await s.keys("shift+tab"); await Bun.sleep(1200); await s.lines("mode " + n); if (n === 0) { await turn(s, "edit-plain", () => s.keys("enter")) } }
  await s.type("/permissions")
  await Bun.sleep(2000)
  await s.lines("permissions")
  await s.keys("esc")
  await s.end()
}

try { await main() } catch (error) { say("FAILED", error?.stack) }
