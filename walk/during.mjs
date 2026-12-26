import fs from "node:fs"
import path from "node:path"
import { Database } from "bun:sqlite"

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
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", "What do we sell?"], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  say(h, "opened", id, opened.code)
  const execution = async () => JSON.parse((await sh(["vibest", "ls", "--stopped"])).out).data.find((s) => s.sessionId === id)?.execution
  const rest = async (ms = 60000) => {
    const end = Date.now() + ms
    let calm = 0
    while (Date.now() < end && calm < 6) { const e = await execution(); calm = e && e.outcome !== null ? calm + 1 : 0; await Bun.sleep(500) }
    if (calm < 6) say(h, "NOT AT REST")
  }
  const send = async (text, ...flags) => say(h, "send", ...flags, text, (await sh(["vibest", "send", ...flags, id, "--", text])).code)
  const dump = async (name) => {
    const db = new Database(HOME + "/.vibest/vibest.db", { readonly: true })
    const executions = db.query("SELECT * FROM execution WHERE session_id = ? ORDER BY id").all(id)
    const inbox = db.query("SELECT * FROM inbox WHERE recipient_session_id = ? ORDER BY id").all(id)
    db.close()
    const page = JSON.parse((await sh(["vibest", "api", "experimental.session.transcript", "--session-id", id, "--limit", "200"])).out)
    fs.writeFileSync(path.join(OUT, "during-" + name + ".json"), JSON.stringify({ executions, inbox, page }, null, 1))
    for (const e of executions) say(h, name, "execution", JSON.stringify(e).slice(0, 330))
    for (const r of inbox) say(h, name, "message", r.id, r.status, "execution", r.recipient_execution_id, String(r.text).slice(0, 40))
    for (const m of page.messages) say(h, name, m.role, m.metadata.executionId, m.metadata.time, JSON.stringify(m.metadata.delivered?.map((d) => d.messageId)), m.parts.map((p) => (p.text ?? p.type).slice(0, 70).replaceAll("\n", "/")).join(" | "))
    say(h, name, "waiting", JSON.stringify(page.waiting?.map((w) => w.text)))
  }
  await rest()
  await send("Tell the story of the garden."); await Bun.sleep(6000)
  say(h, "still at work", (await execution())?.outcome)
  await send("Then thank the warehouse.", "--steer"); await Bun.sleep(1500); await dump("steer-waits"); await rest(); await dump("steer")
  await send("Tell the story of the garden."); await Bun.sleep(6000)
  say(h, "still at work", (await execution())?.outcome)
  await send("Look at the logo."); await rest(); await dump("send")
  await send("Wait until the warehouse answers."); await Bun.sleep(6000)
  say(h, "still at work", (await execution())?.outcome)
  await send("What do we sell?", "--steer"); await rest(); await dump("tool")
}
await Promise.all(process.argv.slice(2).map(async (h, n) => {
  await Bun.sleep(n * 5000)
  try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
}))
say("END")
