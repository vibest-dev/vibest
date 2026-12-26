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
  const page = async (id, ...flags) => {
    const r = await sh(["vibest", "api", "experimental.session.transcript", "--session-id", id, ...flags])
    try { return JSON.parse(r.out) } catch { return { bad: (r.out + r.err).slice(0, 300) } }
  }
  const shown = (p) => p.bad ?? JSON.stringify({ messages: p.messages.map((m) => [m.id.split(":").pop(), m.role, m.metadata.executionId, m.metadata.delivered?.map((d) => d.text), m.parts.map((x) => (x.text ?? x.type).slice(-90)).join(" | ")]), waiting: p.waiting, turns: p.turns.map((t) => [t.executionId, t.outcome]), cursor: p.cursor, replaced: p.replaced })
  const opening = sh(["vibest", "--harness", h, "--runtime", "hc", "--detach"], 180000)
  let id, last
  const began = Date.now()
  while (Date.now() - began < 30000) {
    id ??= JSON.parse((await sh(["vibest", "ls", "--stopped"])).out || '{"data":[]}').data.find((s) => s.harness === h)?.sessionId
    if (id !== undefined) { const now = shown(await page(id)); if (now !== last) say(h, (last = now)) }
    await Bun.sleep(400)
  }
  const opened = await opening
  id ??= /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  say(h, "opened", id, opened.code)
  const before = await page(id)
  say(h, "send", (await sh(["vibest", "send", id, "--", "What do we sell?"])).code)
  await Bun.sleep(8000)
  say(h, "whole", shown(await page(id)))
  if (before.cursor?.after) say(h, "after", shown(await page(id, "--after", before.cursor.after)))
  fs.writeFileSync(path.join(OUT, "page.json"), JSON.stringify(await page(id), null, 1))
}
for (const h of process.argv.slice(2)) try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
say("END")
