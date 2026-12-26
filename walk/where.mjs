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
  const t = /\bt\d+\b/.exec((await sh(["vibest", "api", "session.get", "--session-id", id])).out)?.[0]

  let ended = false
  const press = async () => {
    let calm = 0, was = ""
    while (!ended) {
      const seen = await hc("read", t)
      calm = seen === was ? calm + 1 : 0
      was = seen
      if (calm >= 4) { say(h, "   (enter)"); await hc("keys", t, "enter"); calm = 0 }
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

  const cost = { inbox: [], messages: [] }
  const follow = {}
  let messages = []
  const look = async () => {
    const t0 = performance.now()
    const inbox = (await call("GET", at + "/inbox")).data ?? []
    const t1 = performance.now()
    messages = ((await call("GET", at + "/message?limit=50")).data ?? []).toReversed()
    cost.inbox.push(t1 - t0)
    cost.messages.push(performance.now() - t1)
    const said = messages.flatMap((m) => (m.metadata.delivered ?? []).map((d) => d.text))
    for (const [text, f] of Object.entries(follow)) {
      const waits = inbox.find((i) => i.payload.text === text)
      const now = said.includes(text) ? (waits ? "in both" : "in the conversation") : waits ? "in the list (" + waits.delivery + ")" : "NOWHERE"
      const since = Date.now() - f.sent
      if (now === "NOWHERE" && f.was === "NOWHERE") f.nowhere += Date.now() - f.last
      f.last = Date.now()
      if (now !== f.was) say(h, "  '" + text + "' after", since, "ms:", now)
      f.was = now
    }
    const others = inbox.filter((i) => !(i.payload.text in follow)).map((i) => i.payload.text.slice(0, 60))
    const line = others.join(" | ")
    if (line !== look.others) say(h, "  the list also has:", line || "nothing")
    look.others = line
    return inbox
  }
  const until = async (is, ms) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      const inbox = await look()
      if (is(inbox)) return true
      await Bun.sleep(100)
    }
    return false
  }
  const runs = () => messages.some((m) => m.parts.some((p) => p.type === "dynamic-tool" && p.state === "input-available"))
  const rests = () => messages.length > 0 && messages.at(-1).role === "system"
  const send = async (text) => {
    follow[text] = { sent: Date.now(), last: Date.now(), nowhere: 0 }
    const r = await call("POST", "/api/session/" + id + "/send", { text })
    say(h, "sent '" + text + "'", r.error ?? "")
  }

  say(h, "a command runs:", await until(runs, 60000))
  await Bun.sleep(2000)
  await send("The docs too, please.")
  await until((inbox) => inbox.some((i) => i.payload.text === "The docs too, please."), 3000)
  const item = (await look()).find((i) => i.payload.text === "The docs too, please.")
  say(h, "Send now", item?.id, (await call("PATCH", at + "/inbox/" + item?.id, { delivery: "steer" })).error ?? "")
  await until(() => follow["The docs too, please."].was === "in the conversation", 60000)
  say(h, "rests:", await until(rests, 90000))
  await Bun.sleep(3000)
  await send("Once more, please.")
  await until(() => follow["Once more, please."].was === "in the conversation", 60000)
  say(h, "rests:", await until(rests, 60000))
  for (const [text, f] of Object.entries(follow)) say(h, "RESULT '" + text + "' was nowhere for about", f.nowhere, "ms; at the end", f.was)
  if (!/agy|grok/.test(h)) {
    await Bun.sleep(3000)
    const before = messages.length
    const r = await call("POST", at + "/command", { name: "compact", text: "", files: [] })
    say(h, "/compact", r.error ?? "")
    await until(() => messages.length > before && rests(), 25000)
  }
  await look()
  for (const m of messages) say(h, "RESULT ", m.role, m.metadata.executionId, m.parts.map((p) => p.type === "text" ? JSON.stringify(p.text.slice(-50)) : p.type === "data-vibest-idle" ? p.data.outcome + " " + JSON.stringify(p.data.error ?? null) + " " + (p.data.endedAt - p.data.allocatedAt) + " ms" : p.type === "dynamic-tool" ? "step " + p.state : p.type + " " + JSON.stringify(p.data ?? "").slice(0, 80)).join(" ; "))
  const middle = (all) => all.toSorted((a, b) => a - b)[all.length >> 1]?.toFixed(1)
  say(h, "RESULT the list took", middle(cost.inbox), "ms, the messages", middle(cost.messages), "ms,", cost.inbox.length, "times")
  ended = true
  await pressing
  stop.abort()
  await sh(["vibest", "stop", id])
}
for (const h of process.argv.slice(2)) try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
say("END")
process.exit(0)
