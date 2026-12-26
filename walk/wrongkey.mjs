import path from "node:path"

const HOME = process.env.HOME
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const h = process.argv[2]
const repo = path.join(HOME, "Projects", h, "shop")
const sh = async (argv, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return (out + err).replace(/https?:\/\/[^\s│]+/g, "https://login.example").replace(/^.*redirectTarget.*$/gm, "")
}
const unix = path.join(HOME, ".vibest", "vibest.sock")
const { protocol } = await (await fetch("http://localhost/api/server/ping", { unix })).json()
const call = async (method, url, body) => {
  const r = await fetch("http://localhost" + url, { unix, method, headers: { "vibest-protocol": String(protocol), ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) })
  const text = await r.text()
  return r.ok ? (text === "" ? {} : JSON.parse(text)) : { error: r.status + " " + text.slice(0, 200) }
}
say("hc ls", (await sh(["hc", "ls", "--help"])).slice(0, 1500))
const RESULTS = []
const trial = async (name, first, later, before) => {
  say("=====", name)
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", first], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened)?.[0]
  if (!id) return say("not opened", opened.slice(0, 600))
  const t = /\bt\d+\b/.exec(await sh(["vibest", "api", "session.get", "--session-id", id]))?.[0]
  const at = "/api/experimental/session/" + id
  const look = async (when, screen = false) => {
    const { session = {} } = await call("GET", "/api/session/" + id)
    const told = (await call("GET", "/api/session/status"))[id]?.status
    const waits = ((await call("GET", at + "/inbox")).data ?? []).map((i) => [i.id, i.payload.text, i.failed])
    let status = "?"
    try { const all = JSON.parse(await sh(["hc", "ls", "--json"])); const list = Array.isArray(all) ? all : (all.terminals ?? Object.values(all).find(Array.isArray) ?? []); status = JSON.stringify((list.find((x) => JSON.stringify(x).includes('"' + t + '"')) ?? {}).status) } catch (e) { status = String(e).slice(0, 80) }
    say(when, "| vibest", session.state, "status", told, "needs", session.needs, "execution", session.execution?.executionId, session.execution?.outcome, "| hc", status, "| waits", JSON.stringify(waits))
    if (screen) say("SCREEN\n" + (await sh(["hc", "read", t])).split("\n").filter((l) => l.trim()).slice(-32).join("\n"))
    return { waits: waits.length, state: session.state, execution: session.execution?.executionId, outcome: session.execution?.outcome }
  }
  const quiet = async (label, ms) => {
    const end = Date.now() + ms
    let last
    while (Date.now() < end) {
      const { session = {} } = await call("GET", "/api/session/" + id)
      const now = [session.status, session.state, session.execution?.executionId, session.execution?.outcome].join(" ")
      if (now !== last) say("  ", label, "changed:", (last = now))
      await Bun.sleep(300)
    }
  }
  await quiet("first", 25000)
  await look("after the first turn", true)
  if (before) { say("typed", before, (await sh(["hc", "send", "--force", t, before])).trim().slice(0, 100)); await quiet("before", 4000); await look("after " + before, true) }
  for (const text of later) {
    await call("POST", "/api/session/" + id + "/send", { text })
    say("sent", text)
    await quiet("message", 25000)
    const now = await look("after '" + text + "'", true)
    RESULTS.push([name, text, now.waits === 0 ? "delivered" : "STILL WAITS", now.execution, now.outcome].join(" | "))
    if (now.waits > 0) for (const key of ["esc", "enter"]) {
      await sh(["hc", "keys", t, key])
      say("pressed", key)
      await quiet("key", 12000)
      const then = await look("after " + key, true)
      if (then.waits === 0) { await look("later", true); RESULTS.push(name + " | " + text + " | delivered after " + key); break }
    }
  }
  const log = JSON.parse(await sh(["vibest", "api", "experimental.session.log", "--session-id", id, "--limit", "500", "--full"]))
  for (const e of log.data ?? log.events ?? []) say("LOG", JSON.stringify(e).slice(0, 260))
  await sh(["vibest", "stop", id])
}
for (const [name, first, later, before] of [
  ["wrong key first", "Fail with a wrong key, please.", ["Say hello, please.", "Say hello again, please."]],
  ["wrong key second", "Say hello, please.", ["Fail with a wrong key, please.", "Say hello, please."]],
  ["bad request first", "Fail with a bad request, please.", ["Say hello, please."]],
  ["login open", "Fail with a wrong key, please.", ["Say hello, please."], "/login"],
]) try { await trial(name, first, later, before) } catch (error) { say("FAILED", error?.stack) }
for (const r of RESULTS) say("RESULT", r)
say("END")
process.exit(0)
