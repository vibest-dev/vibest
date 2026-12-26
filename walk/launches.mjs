import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)

const run = async (h) => {
  const OUT = path.join("/tmp/out", h)
  fs.mkdirSync(OUT, { recursive: true })
  const repo = path.join(HOME, "Projects", h, "shop")
  const sh = async (argv, ms = 90000) => {
    const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return { out, err, code }
  }
  const hc = async (...args) => (await sh(["hc", ...args])).out
  if (h === "agy") {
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
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", process.env.PROMPT ?? "Work while I look."], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  say(h, "opened", id, opened.code, opened.err.slice(0, 200))
  let t = /\bt\d+\b/.exec((await sh(["vibest", "api", "session.get", "--session-id", id])).out)?.[0]

  let ended = false
  const press = async () => {
    let calm = 0, was = ""
    while (!ended) {
      const seen = await hc("read", t)
      calm = seen === was ? calm + 1 : 0
      was = seen
      if (false) { say(h, "   (enter)"); await hc("keys", t, "enter"); calm = 0 }
      await Bun.sleep(1500)
    }
  }
  const pressing = press()


  const unix = path.join(HOME, ".vibest", "vibest.sock")
  const { protocol } = await (await fetch("http://localhost/api/server/ping", { unix })).json()
  const call = async (method, url, body) => {
    const r = await fetch("http://localhost" + url, { unix, method, headers: { "vibest-protocol": String(protocol), ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) })
    const text = await r.text()
    if (!r.ok) return { error: r.status + " " + text.slice(0, 200) }
    return text === "" ? {} : JSON.parse(text)
  }
  const at = "/api/experimental/session/" + id
  const stop = new AbortController()
  const feed = await fetch("http://localhost/api/event?sessionId=" + id, { unix, headers: { "vibest-protocol": String(protocol) }, signal: stop.signal })
  void (async () => {
    let rest = ""
    for await (const chunk of feed.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split("\n")
      rest = lines.pop()
      for (const line of lines) {
        const type = /"type":\s*"(session\.(inbox|execution)[a-z._]*)"/.exec(line)?.[1]
        if (type) say(h, "     event", type)
      }
    }
  })().catch(() => {})

  let messages = []
  const look = async () => { messages = ((await call("GET", at + "/message?limit=100")).data ?? []).toReversed() }
  const ends = () => messages.filter((m) => m.role === "system").length
  const over = async (count, ms) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      await look()
      if (ends() >= count) { await Bun.sleep(2500); await look(); return true }
      await Bun.sleep(300)
    }
    return false
  }
  say(h, "over:", await over(1, 220000))
  const waits = async () => JSON.stringify(((await call("GET", at + "/inbox")).data ?? []).map((i) => [i.id, i.delivery, i.payload.text, i.failed]))
  const FAIL = "/tmp/fail-compact", SLOW = "/tmp/slow-compact"
  const state = async (when) => {
    const { session = {} } = await call("GET", "/api/session/" + id)
    say(h, "  state", when, session.state, "needs", session.needs, "execution", session.execution?.executionId, session.execution?.outcome, session.execution?.summary?.slice(0, 120), "waits:", await waits())
  }
  const wake = async () => {
    await sh(["vibest", "stop", id])
    await Bun.sleep(3000)
    await look()
    const count = ends()
    const was = t
    say(h, "sent /compact to the stopped session", JSON.stringify(await call("POST", "/api/session/" + id + "/send", { text: "/compact" })))
    for (let n = 0; n < 40 && t === was; n++) { await Bun.sleep(250); const { session = {} } = await call("GET", "/api/session/" + id); t = /\bt\d+\b/.exec(JSON.stringify(session.terminal ?? {}))?.[0] ?? was }
    say(h, "terminal", was, "->", t)
    return count
  }
  const type = async (text) => { say(h, "typed", text); await hc("send", "--force", t, text) }
  const screen = async () => say(h, "SCREEN", JSON.stringify((await hc("read", t)).split("\n").filter((l) => l.trim()).slice(-14)))

  say(h, "== refused at once, then a prompt in the terminal")
  fs.writeFileSync(FAIL, "")
  let count = await wake()
  say(h, "over:", await over(count + 1, 90000))
  fs.rmSync(FAIL, { force: true })
  await state("after the refusal")
  await type("Say hello, please.")
  say(h, "over:", await over(count + 2, 60000))
  await state("after the prompt")

  for (const during of [false, true]) {
    say(h, "== a compaction of two requests of 40 s" + (during ? ", with a prompt typed after 25 s" : ""))
    fs.writeFileSync(SLOW, "40000")
    count = await wake()
    await Bun.sleep(25000)
    await state("after 25 s")
    if (during) await type("Say hello, please.")
    await Bun.sleep(43000)
    await state("after 68 s")
    await screen()
    say(h, "over:", await over(count + 1, 60000))
    fs.rmSync(SLOW, { force: true })
    if (during) say(h, "over, the prompt:", await over(count + 2, 40000))
    await state("at the end")
    await screen()
  }
  await Bun.sleep(3000)
  await look()
  say(h, "RESULT at the end waits:", await waits())
  const log = await sh(["vibest", "api", "experimental.session.log", "--session-id", id, "--limit", "500", "--full"])
  fs.writeFileSync(path.join(OUT, "log.json"), log.out + log.err)
  for (const m of messages) say(h, "RESULT ", m.role, m.metadata.executionId ?? "-", m.parts.map((p) => p.type === "text" ? JSON.stringify(p.text.slice(-160)) : p.type === "data-vibest-idle" ? "END " + p.data.outcome + " " + JSON.stringify(p.data.error ?? null) : p.type === "dynamic-tool" ? "step " + p.state : p.type + " " + JSON.stringify(p.data ?? "").slice(0, 120)).join(" ; "))
  fs.writeFileSync(path.join(OUT, "list.json"), JSON.stringify(messages, null, 1))
  const got = await sh(["vibest", "api", "session.get", "--session-id", id])
  say(h, "SESSION", got.out.replace(/\s+/g, " ").slice(0, 700))
  ended = true
  await pressing
  stop.abort()
  await sh(["vibest", "stop", id])
}
for (const h of process.argv.slice(2)) try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
say("END")
process.exit(0)
