import fs from "node:fs"
import path from "node:path"
import { Database } from "bun:sqlite"

const HOME = process.env.HOME
const say = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)
const clock = (n) => n && new Date(n).toISOString().slice(11, 23)
const PORTS = { agy: 8123, grok: 8124 }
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
say("hc run", (await hc("run", "--bg", "--keep", "--name", "agy0")).slice(0, 200))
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
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", "What do we sell?"], 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  say(h, "opened", id, opened.code, opened.err.slice(0, 200))
  await Bun.sleep(3000)
  const t = /\bt\d+\b/.exec((await sh(["vibest", "api", "session.get", "--session-id", id])).out)?.[0]
  const row = async () => JSON.parse((await sh(["vibest", "ls", "--stopped"])).out).data.find((s) => s.sessionId === id)
  const hcState = async () => { try { const x = JSON.parse(await hc("ls", "--json")).terminals.find((y) => y.address === t); return x.status + "/" + x.turn } catch { return "?" } }
  const serves = async () => { try { return await (await fetch("http://127.0.0.1:" + PORTS[h])).text() } catch { return "no" } }
  const send = async (text, ...flags) => say(h, "send", ...flags, text, (await sh(["vibest", "send", ...flags, id, "--", text])).code)
  const until = async (reply, ms = 40000) => {
    const began = Date.now()
    let s
    while (Date.now() - began < ms) {
      s = await row()
      if (s?.execution?.outcome === "completed" && s.execution.summary.includes(reply)) break
      await Bun.sleep(150)
    }
    const right = s?.execution?.outcome === "completed" && s.execution.summary.includes(reply)
    say(h, right ? "ANSWERED" : "NOT ANSWERED", JSON.stringify(reply), "after", ((Date.now() - began) / 1000).toFixed(1) + " s, execution", s?.execution?.executionId, s?.execution?.outcome, JSON.stringify(s?.execution?.summary), "| session", s?.status, "hc", await hcState(), "server", await serves())
  }
  let n = 0
  const shot = async (name) => { const seen = await hc("read", t); fs.writeFileSync(path.join(OUT, String(++n).padStart(2, "0") + "-" + name + ".txt"), seen); say(h, "   ", seen.split("\n").map((l) => l.trim()).filter(Boolean).slice(-9).map((l) => l.replace(/─{5,}/g, "──").slice(0, 90)).join(" // ")) }

  const told = async () => JSON.parse((await sh(["vibest", "api", "session.status"])).out)[id]?.status
  const shows = (status, needs) => needs === "answer" ? "Needs you" : ["working", "blocked", "error"].includes(status) ? status : needs === "look" ? "Done" : status
  const look = async (when) => { const [status, s, hcSays, server] = [await told(), await row(), await hcState(), await serves()]; say(h, "STATUS", when.padEnd(34), "| client shows", shows(status, s?.needs).padEnd(8), "| session.status", status, "needs", s?.needs, "state", s?.state, "| hc", hcSays, "| server", server) }
  const events = Bun.spawn(["vibest", "api", "event.subscribe"], { cwd: repo, stdin: "ignore", stdout: "pipe", stderr: "ignore" })
  ;(async () => {
    let left = "", last
    for await (const chunk of events.stdout) {
      left += new TextDecoder().decode(chunk)
      const lines = left.split("\n"); left = lines.pop()
      for (const line of lines) {
        if (!line.includes('"session.status"') || !line.includes(id)) continue
        const status = /"status":\{[^{}]*"status":"(\w+)"/.exec(line)?.[1] ?? line.slice(0, 200)
        if (status !== last) say(h, "    event session.status", last ?? "-", "->", status)
        last = status
      }
    }
  })()
  await until("Four plants"); await look("first answer")
  await send("Serve the shop of " + h + "."); await Bun.sleep(700); await look("serve: during the turn"); await until("The shop is served."); await look("serve: right after the answer")
  await Bun.sleep(6000); await look("serve: 6 s later"); await shot("served")
  say(h, "looked", (await sh(["vibest", "api", "session.markSeen", "--session-id", id])).code); await look("after the person looked")
  for (const round of [1, 2]) {
    await send("Think about the garden."); await Bun.sleep(2500); await look("garden " + round + ": during the turn"); await shot("garden-during")
    for (let i = 0; i < 150 && (await row())?.execution?.outcome === null; i++) await Bun.sleep(200)
    await look("garden " + round + ": right after the answer"); await Bun.sleep(5000); await look("garden " + round + ": 5 s later"); await shot("garden-after")
  }
  await send("Think about the garden."); await Bun.sleep(4000); await look("stop: before"); say(h, "interrupt", (await sh(["vibest", "interrupt", id])).out.trim().slice(0, 160)); await look("stop: after"); await Bun.sleep(4000); await look("stop: 4 s later")
  await send("Is it open?"); await until("It is open."); await look("asked after the stop")
  events.kill()
  const db = new Database(HOME + "/.vibest/vibest.db", { readonly: true })
  for (const r of db.query("SELECT * FROM execution WHERE session_id = ? ORDER BY id").all(id)) say(h, "execution", r.id, clock(r.allocated_at), clock(r.ended_at), r.outcome, JSON.stringify((r.reply ?? "").slice(-40)))
  for (const r of db.query("SELECT * FROM inbox WHERE recipient_session_id = ? ORDER BY id").all(id)) say(h, "message", r.id, r.delivery, r.status, r.recipient_execution_id, clock(r.enqueued_at), r.text.slice(0, 40))
  db.close()
}
for (const h of process.argv.slice(2)) try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
say("END")
