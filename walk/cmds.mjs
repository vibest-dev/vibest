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
  const skill = "---\nname: note\ndescription: Take a note\n---\n\nWrite one line about the shop.\n"
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
  for (const dir of { claude: [".claude/commands"], pi: [".pi/agent/prompts"], opencode: [".config/opencode/commands"] }[h]) put(path.join(HOME, dir, "again.md"), "---\ndescription: Again\n---\n\nTake one step. $ARGUMENTS\n")
  put(path.join(HOME, { claude: ".claude/skills", pi: ".pi/agent/skills", opencode: ".config/opencode/skills" }[h], "note", "SKILL.md"), skill)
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
  const listed = await call("GET", "/api/experimental/command?sessionId=" + id)
  const named = (listed.data ?? listed.commands ?? (Array.isArray(listed) ? listed : [])).filter((c) => !c.terminal).map((c) => c.name)
  const catalog = await call("GET", "/api/harness/" + h + "/model")
  say(h, "models", JSON.stringify(catalog).slice(0, 700))
  say(h, "refused", JSON.stringify(await call("POST", "/api/session/" + id + "/send", { text: "/" + ({ claude: "diff", opencode: "models" }[h] ?? "quit") })))
  say(h, "commands", JSON.stringify(named), listed.error ?? "")
  for (const text of ["/again", ...named.filter((n) => n.includes("note")).map((n) => "/" + n + " for me"), "Say hello, please.", "/again and again"]) {
    const count = ends()
    const r = await call("POST", "/api/session/" + id + "/send", { text })
    say(h, "sent '" + text + "'", r.error ?? "", "over:", await over(count + 1, 220000))
  }
  for (const m of messages) say(h, "RESULT ", m.role, m.metadata.executionId ?? "-", "delivered", JSON.stringify(m.metadata.delivered?.map((d) => d.text)), "| parts", m.parts.map((p) => p.type === "text" ? JSON.stringify(p.text.slice(-160)) : p.type === "data-vibest-idle" ? "END " + p.data.outcome + " " + JSON.stringify(p.data.error ?? null) : p.type === "dynamic-tool" ? "step " + p.state : p.type + " " + JSON.stringify(p.data ?? "").slice(0, 120)).join(" ; "))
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
