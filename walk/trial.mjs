import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const OUT = "/tmp/out"
const which = process.argv.slice(2)

const sh = async (argv, cwd = HOME, ms = 90000) => {
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const json = async (argv, cwd) => {
  const r = await sh(argv, cwd)
  try { return JSON.parse(r.out) } catch { say("NOT JSON", argv.join(" "), r.code, r.err.slice(0, 600), r.out.slice(0, 300)); return undefined }
}
const page = (id, repo, ...more) => json(["vibest", "api", "experimental.session.transcript", "--session-id", id, ...more], repo)
const row = async (id, repo) => (await json(["vibest", "ls", "--stopped"], repo))?.data?.find((s) => s.sessionId === id)

const idle = async (id, repo, after, ms = 60000) => {
  const end = Date.now() + ms
  let calm = 0
  while (Date.now() < end) {
    const s = await row(id, repo)
    const e = s?.execution
    calm = e && e.outcome !== null && (after === undefined || (e.executionId ?? 0) > after) ? calm + 1 : 0
    if (calm >= 4) return e
    await Bun.sleep(500)
  }
  say("NOT IDLE", id, JSON.stringify((await row(id, repo))?.execution), (await row(id, repo))?.status)
  return undefined
}

const PARTS = /^(reasoning|dynamic-tool|file)$/
const refOf = (p) => (p.providerMetadata ?? p.callProviderMetadata)?.vibest?.ref

const keep = async (h, name, id, repo) => {
  const dir = path.join(OUT, h)
  const whole = await page(id, repo, "--limit", "200")
  if (whole === undefined) return
  const parts = {}
  for (const p of whole.messages.flatMap((m) => m.parts)) if (PARTS.test(p.type)) parts[refOf(p)] = await page(id, repo, "--part", refOf(p))
  fs.writeFileSync(path.join(dir, name + ".json"), JSON.stringify({ page: whole, parts }, null, 2))
  say(h, name, whole.messages.length, "messages", Object.keys(parts).length, "parts", "replaced", whole.replaced)
}

const screen = async (h, name, id, repo) => fs.writeFileSync(path.join(OUT, h, name + ".txt"), (await sh(["vibest", "read", id], repo)).out)

const run = async (h) => {
  const repo = path.join(HOME, "Projects", h, "shop")
  fs.mkdirSync(path.join(OUT, h), { recursive: true })
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach"], repo, 180000)
  const id = /ses_[0-9A-Za-z]{26}/.exec(opened.out + opened.err)?.[0]
  say(h, "opened", id, opened.code, opened.err.slice(0, 500), opened.out.slice(0, 300))
  if (id === undefined) return
  await Bun.sleep(6000)
  const one = await json(["vibest", "api", "session.get", "--session-id", id], repo)
  fs.writeFileSync(path.join(OUT, h, "session.json"), JSON.stringify(one, null, 1))
  const terms = (await sh(["hc", "ls"], repo)).out
  fs.writeFileSync(path.join(OUT, h, "hc-ls.txt"), terms)
  await screen(h, "screen-0", id, repo)

  const last = async () => (await row(id, repo))?.execution?.executionId ?? 0
  const send = async (text, ...flags) => {
    const r = await sh(["vibest", "send", ...flags, id, "--", text], repo)
    if (r.code !== 0) say(h, "send", r.code, r.err.slice(0, 300))
  }
  const turn = async (name, text, ms) => {
    const before = await last()
    await send(text)
    const e = await idle(id, repo, before, ms)
    say(h, name, JSON.stringify(e))
    await screen(h, "screen-" + name, id, repo)
  }
  const type = async (text) => {
    const now = JSON.stringify(await json(["vibest", "api", "session.get", "--session-id", id], repo))
    const t = /\bt\d+\b/.exec(now)?.[0]
    if (t === undefined) say(h, "NO TERMINAL", now.slice(0, 600))
    const r = await sh(["hc", "send", t, text], repo)
    if (r.code !== 0) say(h, "hc send", t, r.code, r.err.slice(0, 300), r.out.slice(0, 300))
  }

  await turn("edit", "The cart asks for the stock of each plant on its own. Ask for all of them at once.", 120000)
  await keep(h, "after-edit", id, repo)

  let before = await last()
  await send("Wait until the warehouse answers.")
  await Bun.sleep(6000)
  await send("And tell me how long it took.", "--steer")
  await send("Then thank the warehouse.")
  await Bun.sleep(3000)
  await keep(h, "waiting", id, repo)
  await idle(id, repo, before, 90000)
  await Bun.sleep(4000)
  await idle(id, repo, before, 60000)
  await screen(h, "screen-steer", id, repo)

  await turn("helper", "Ask a helper to check the prices.", 60000)
  await Bun.sleep(25000)
  await idle(id, repo, undefined, 60000)
  await screen(h, "screen-helper2", id, repo)

  await turn("logo", "Look at the logo.", 60000)

  before = await last()
  await send("Watch the server.")
  await Bun.sleep(8000)
  await keep(h, "running", id, repo)
  const stopped = await sh(["vibest", "interrupt", id], repo)
  if (stopped.code !== 0) say(h, "interrupt", stopped.err.slice(0, 300))
  say(h, "interrupted", JSON.stringify(await idle(id, repo, before, 30000)))
  await screen(h, "screen-interrupt", id, repo)

  await type("!git status --short")
  await Bun.sleep(5000)
  await screen(h, "screen-bang", id, repo)
  await keep(h, "bang", id, repo)

  await type("/compact")
  await Bun.sleep(12000)
  await screen(h, "screen-compact", id, repo)
  await turn("sell", "What do we sell?", 60000)
  await keep(h, "first", id, repo)

  await type(h === "claude" || h === "agy" ? "/clear" : "/new")
  await Bun.sleep(5000)
  await screen(h, "screen-new", id, repo)
  await turn("second", "What do we sell in our shop?", 60000)
  await keep(h, "second", id, repo)
  fs.writeFileSync(path.join(OUT, h, "session-after.json"), JSON.stringify(await json(["vibest", "api", "session.get", "--session-id", id], repo), null, 1))
  await sh(["vibest", "stop", id], repo)
}

await Promise.all(which.map(async (h, n) => {
  await Bun.sleep(n * 8000)
  try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
  say(h, "END")
}))
