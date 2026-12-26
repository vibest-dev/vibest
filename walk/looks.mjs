import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

const first = (page) => ({ messages: page.messages, turns: page.turns, waiting: page.waiting, after: page.cursor.after })
const take = (view, page) => {
  const from = page.messages.length === 0 ? -1 : view.messages.findIndex((m) => m.id === page.messages[0].id)
  if (page.replaced && from === -1) return first(page)
  const ids = new Set(page.turns.map((t) => t.executionId))
  return {
    messages: [...(from === -1 ? view.messages : view.messages.slice(0, from)), ...page.messages],
    turns: [...view.turns.filter((t) => !ids.has(t.executionId)), ...page.turns],
    waiting: page.waiting,
    after: page.cursor.after ?? view.after,
  }
}
const shown = ({ messages, turns, waiting }) => JSON.stringify({ messages, turns, waiting })
const linesOf = (view) => [
  ...view.messages.flatMap((m) => m.parts.map((p, n) => {
    const fact = p.callProviderMetadata?.vibest
    if (p.type === "dynamic-tool") return "step " + (fact.title || p.toolName) + " [" + (p.state === "input-available" ? "runs" : p.state === "output-error" ? "failed" : "done") + "]"
    if (p.type === "text") return m.role + " says " + JSON.stringify(p.text.slice(-60))
    return p.type + " " + m.id.slice(-12) + "." + n
  })),
  ...view.messages.flatMap((m) => (m.metadata.delivered ?? []).map((d) => "delivered " + JSON.stringify(d.text.slice(0, 40)))),
  ...view.turns.map((t) => "turn " + t.executionId + " " + (t.endedAt === null ? "goes on" : t.outcome)),
  ...view.waiting.map((w) => "waits " + JSON.stringify(w.text.slice(0, 40))),
]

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
  const opened = await sh(["vibest", "--harness", h, "--runtime", "hc", "--detach", "--", "Work while I look."], 180000)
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

  const read = async (after) => {
    const r = await sh(["vibest", "api", "experimental.session.transcript", "--session-id", id, "--limit", "200", ...(after ? ["--after", after] : []), "--full"])
    if (r.code !== 0) throw new Error((r.out + r.err).slice(0, 300))
    return JSON.parse(r.out)
  }

  const looks = []
  let view, was = [], sent = false, same = 0, different = 0
  const look = async () => {
    const page = await read(view?.after)
    const before = view === undefined ? "" : shown(view)
    view = view === undefined ? first(page) : take(view, page)
    const at = { characters: JSON.stringify(page).length, messages: page.messages.length, news: shown(view) !== before, asked: before !== "" }
    looks.push(at)
    const lines = linesOf(view)
    const count = (all, line) => all.filter((each) => each === line).length
    const added = [...new Set(lines)].filter((line) => count(lines, line) > count(was, line))
    const gone = [...new Set(was)].filter((line) => count(was, line) > count(lines, line))
    if (added.length + gone.length > 0) say(h, "look", looks.length, at.characters, "characters | new:", added.join(" ; "), gone.length ? "| gone: " + gone.join(" ; ") : "")
    was = lines
    return page
  }

  const until = Date.now() + 170000
  let rested = 0
  while (Date.now() < until && rested < 4) {
    const from = Date.now()
    const page = await look()
    if (page.messages.length === 0 && view.after !== null) {
      const fresh = await read()
      const again = await look()
      if (again.messages.length === 0) {
        if (shown(first(fresh)) === shown(view)) same++
        else { different++; fs.writeFileSync(path.join(OUT, "different-" + different + ".json"), JSON.stringify({ fresh, view }, null, 1)); say(h, "DIFFERENT") }
      }
    }
    const lines = linesOf(view)
    if (!sent && lines.some((line) => /eight seconds.*runs/.test(line))) {
      sent = true
      const r = await sh(["vibest", "send", id, "--", "The docs too, please."])
      say(h, "sent a message while it works", r.code, r.err.slice(0, 100))
    }
    const over = view.turns.length >= 2 && view.turns.every((turn) => turn.endedAt !== null) && view.waiting.length === 0
    rested = over ? rested + 1 : 0
    await Bun.sleep(Math.max(0, 2000 - (Date.now() - from)))
  }
  ended = true
  await pressing
  const last = await read()
  fs.writeFileSync(path.join(OUT, "page.json"), JSON.stringify(last, null, 1))
  fs.writeFileSync(path.join(OUT, "view.json"), JSON.stringify(view, null, 1))
  const later = looks.filter((l) => l.asked)
  const empty = later.filter((l) => l.messages === 0)
  const news = later.filter((l) => l.messages > 0 && l.news)
  const again = later.filter((l) => l.messages > 0 && !l.news)
  const mean = (all) => (all.length === 0 ? 0 : Math.round(all.reduce((a, l) => a + l.characters, 0) / all.length))
  say(h, "RESULT looks", later.length, "| nothing new", empty.length, "of", mean(empty), "characters | news", news.length, "of", mean(news), "| the turn again without news", again.length, "of", mean(again))
  say(h, "RESULT against a whole page:", same, "times the same,", different, "different; at the end", shown(first(last)) === shown(view) ? "the same" : "DIFFERENT", "| cursor", view.after)
  await sh(["vibest", "stop", id])
}
for (const h of process.argv.slice(2)) try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
say("END")
