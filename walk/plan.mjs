import fs from "node:fs"
import path from "node:path"

const repo = path.join(process.env.HOME, "Projects/agy/shop")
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
const trim = (s) => s.split("\n").map((l) => l.trimEnd()).filter(Boolean).slice(-16).join("\n")
const model = () => fs.readFileSync("/tmp/out/model.log", "utf8").trim().split("\n").slice(-2).map((l) => l.slice(0, 600)).join("\n")
const wait = async (what, check, ms = 30000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return true
    await Bun.sleep(300)
  }
  say("NOT SEEN:", what)
  return false
}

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

const detail = async (t) => { try { const g = JSON.parse(await hc("get", t)); return g.status ?? g.terminal?.status } catch { return "none" } }
const requests = async (id) => (await json("vibest", "api", "experimental.session.requestList", "--session-id", id))?.data ?? []
const status = async (id, t) => {
  const s = (await json("vibest", "api", "session.get", "--session-id", id))?.session
  const open = await requests(id)
  return { needs: s?.needs, execution: s?.execution?.executionId, outcome: s?.execution?.outcome, requests: open.length, asked: open[0]?.asked?.questions?.[0]?.question, hc: (await detail(t))?.state }
}

const main = async () => {
  await onboard()
  const opened = await sh(["vibest", "--harness", "agy", "--runtime", "hc", "--detach", "--", "spawn-helper"], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  fs.writeFileSync("/tmp/out/creator", id)
  await Bun.sleep(1000)
  const t = (await json("vibest", "api", "session.get", "--session-id", id)).session.terminal.target.address
  let on = true
  let last = ""
  const watching = (async () => {
    while (on) {
      const now = JSON.stringify(await status(id, t))
      if (now !== last) say("STATUS", now)
      last = now
      await Bun.sleep(150)
    }
  })()
  const now = () => status(id, t)
  const lines = async (label) => say("LINES", label, "\n" + trim(await hc("read", t)))
  const send = (text) => sh(["vibest", "send", id, "--", text])
  const answer = async (text) => {
    const [request] = await requests(id)
    const r = await sh(["vibest", "api", "experimental.session.requestReply", "--session-id", id, "--request-id", request?.requestId ?? "none", "--data", JSON.stringify({ type: "choices", choices: [[text]] })])
    say("ANSWERED", text, r.code, r.err.slice(0, 300))
  }
  const plan = async (key) => {
    say("=====", key)
    await send(key)
    const shown = await wait(key + " listed", async () => { const s = await now(); return s.hc === "blocked" && s.outcome === "completed" && s.requests === 1 })
    await lines(key)
    say("PLAN", key, "listed:", shown, JSON.stringify(await requests(id)))
    return shown
  }
  const file = (f) => fs.existsSync(f)

  say("===== spawn-helper")
  await wait("the helper started", async () => (await now()).outcome === "completed", 60000)
  say("SESSIONS", (await sh(["vibest", "ls"])).out.slice(0, 1500))

  await plan("plan-review")
  fs.writeFileSync("/tmp/out/release", "")
  const mailed = await wait("the helper's message sent", async () => /helper-wait/.test(model()) && /DONE-helper-wait/.test(model()), 60000)
  say("HELPER", mailed, model())
  await Bun.sleep(12000)
  say("AGENT MESSAGE WHILE THE PLAN WAITS: typed", file("/tmp/mail.txt"), JSON.stringify(await now()))
  await lines("agent message waits")
  await answer("go-ahead")
  const went = await wait("the answer arrived", async () => file("/tmp/go.txt"))
  const goAt = Date.now()
  say("ANSWER FROM THE CLIENT: arrived", went, "requests", (await requests(id)).length)
  const mail = await wait("the agent message arrived after the turn", async () => file("/tmp/mail.txt"), 45000)
  say("AGENT MESSAGE AFTER THE ANSWERED TURN: arrived", mail, "after", Date.now() - goAt, "ms", JSON.stringify(await now()))
  await lines("answered")
  say("MODEL", model())

  if (await plan("plan-again")) {
    await hc("send", "--force", t, "/artifact")
    await Bun.sleep(2000)
    await lines("panel open")
    await send("go-again")
    await Bun.sleep(10000)
    say("WRITTEN WHILE THE PANEL IS OPEN: typed", file("/tmp/go2.txt"), JSON.stringify(await now()))
    await lines("panel still open")
    await hc("keys", t, "esc")
    await Bun.sleep(8000)
    await lines("panel closed")
    say("AFTER THE PANEL CLOSED: typed", file("/tmp/go2.txt"), JSON.stringify(await now()))
    await answer("go-again")
    say("ANSWER FROM THE CLIENT AFTER THE PANEL: arrived", await wait("go-again arrived", async () => file("/tmp/go2.txt")), JSON.stringify(await now()))
    await wait("the turn ended", async () => (await now()).hc === "done")
    await lines("after go-again")
  }

  if (await plan("plan-third")) {
    await hc("send", "--force", t, "go-third")
    const gone = await wait("the question went", async () => (await requests(id)).length === 0, 15000)
    say("ANSWERED IN THE TERMINAL: question gone", gone, "arrived", await wait("go-third arrived", async () => file("/tmp/go3.txt")), JSON.stringify(await now()))
    await lines("after go-third")
  }
  say("MODEL", model())
  on = false
  await watching
}

try { await main() } catch (error) { say("FAILED", error?.stack) }
