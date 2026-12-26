import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const shown = (messages) => JSON.stringify(messages)
const summary = (part) => {
  if (part.type === "file") return { ...part, url: "" }
  if (part.type !== "dynamic-tool") return part
  if (part.state === "output-error") return { ...part, input: null, errorText: "failed" }
  return { ...part, input: null, ...(part.state === "output-available" && { output: null }) }
}
const linesOf = (messages) => messages.flatMap((m) => [
  ...m.parts.map((p, n) => {
    const fact = p.callProviderMetadata?.vibest
    if (p.type === "dynamic-tool") return "step " + (fact.title || p.toolName) + " [" + (p.state === "input-available" ? "runs" : p.state === "output-error" ? "failed" : "done") + "]"
    if (p.type === "text") return m.role + " says " + JSON.stringify(p.text.slice(-60))
    if (p.type === "data-vibest-idle") return m.id + " " + p.data.outcome + " " + JSON.stringify(p.data.commands)
    return p.type + " " + m.id.slice(-12) + "." + n
  }),
  ...(m.metadata.delivered ?? []).map((d) => "delivered " + JSON.stringify(d.text.slice(0, 40))),
])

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

  const api = async (...args) => {
    const r = await sh(["vibest", "api", ...args, "--session-id", id, "--full"])
    if (r.code === 0) return JSON.parse(r.out)
    return { error: /InvalidCursor|MessageNotFound/.exec(r.out + r.err)?.[0] ?? (r.out + r.err).trim().slice(0, 300) }
  }
  const list = (cursor) => api("experimental.session.message.list", "--limit", "200", ...(cursor ? ["--cursor", cursor] : []))

  const unix = path.join(HOME, ".vibest", "vibest.sock")
  const { protocol } = await (await fetch("http://localhost/api/server/ping", { unix })).json()
  const stop = new AbortController()
  const feed = await fetch("http://localhost/api/event?sessionId=" + id, { unix, headers: { "vibest-protocol": String(protocol) }, signal: stop.signal })
  say(h, "listens", feed.status, feed.ok ? "" : (await feed.text()).slice(0, 200))
  const heard = { all: 0, updated: 0, types: {} }
  let wake = () => {}
  const listening = (async () => {
    let rest = ""
    for await (const chunk of feed.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split("\n")
      rest = lines.pop()
      for (const line of lines) {
        const type = /"type":\s*"([a-z._]+)"/.exec(line)?.[1]
        if (type === undefined) continue
        heard.types[type] = (heard.types[type] ?? 0) + 1
        if (type === "session.message.updated") { heard.updated++; wake() }
      }
    }
  })().catch(() => {})

  let view = [], cursor, was = [], read = 0, sent = false
  const sizes = [], reads = { news: 0, none: 0, again: 0, invalid: 0 }
  const look = async () => {
    read = heard.updated
    let page = await list(cursor)
    if (page.error === "InvalidCursor") { reads.invalid++; view = []; page = await list() }
    if (page.error) throw new Error(page.error)
    const before = shown(view)
    const data = page.data.toReversed()
    const from = data.length === 0 ? -1 : view.findIndex((m) => m.id === data[0].id)
    if (data.length > 0) view = [...(from === -1 ? view : view.slice(0, from)), ...data]
    cursor = page.cursor.previous ?? cursor
    const news = shown(view) !== before
    reads[data.length === 0 ? "none" : news ? "news" : "again"]++
    sizes.push(shown(page).length)
    const lines = linesOf(view)
    const added = lines.filter((line) => !was.includes(line))
    const gone = was.filter((line) => !lines.includes(line))
    if (added.length + gone.length > 0) say(h, "event", read, shown(page).length, "characters | new:", added.join(" ; "), gone.length ? "| gone: " + gone.join(" ; ") : "")
    was = lines
  }
  await look()

  let same = 0, late = 0, different = 0, rested = 0
  const until = Date.now() + 170000
  while (Date.now() < until && rested < 4) {
    await Promise.race([new Promise((done) => { wake = done; if (heard.updated > read) done() }), Bun.sleep(1500)])
    if (heard.updated > read) { await look(); rested = 0; continue }
    const fresh = await list()
    if (heard.updated > read) continue
    if (shown(fresh.data.toReversed()) === shown(view)) same++
    else {
      await Bun.sleep(1000)
      if (heard.updated > read) late++
      else { different++; fs.writeFileSync(path.join(OUT, "different-" + different + ".json"), JSON.stringify({ fresh, view }, null, 1)); say(h, "DIFFERENT without an event") ; await look() }
    }
    if (!sent && linesOf(view).some((line) => /(eight seconds|echo two).*runs/.test(line))) {
      sent = true
      const r = await sh(["vibest", "send", id, "--", "The docs too, please."])
      say(h, "sent a message while it works", r.code, r.err.slice(0, 100))
    }
    const over = view.filter((m) => m.role === "system").length >= (sent ? 2 : 1) && view.at(-1).role === "system"
    rested = over ? rested + 1 : 0
  }
  ended = true
  await pressing
  const last = await list()
  fs.writeFileSync(path.join(OUT, "list.json"), JSON.stringify(last, null, 1))
  say(h, "RESULT events", heard.updated, "| reads", JSON.stringify(reads), "| characters", JSON.stringify(sizes))
  say(h, "RESULT quiet moments: the same as a whole list", same, "| the event came within a second", late, "| missed", different, "| at the end", shown(last.data.toReversed()) === shown(view) ? "the same" : "DIFFERENT")
  say(h, "RESULT all events", JSON.stringify(heard.types))

  const small = []
  let next
  do {
    const page = await api("experimental.session.message.list", "--limit", "2", ...(next ? ["--cursor", next] : []))
    if (page.error) throw new Error(page.error)
    small.push(...page.data)
    next = page.cursor.next
  } while (next !== undefined)
  say(h, "RESULT pages of two give", small.length, "messages,", shown(small) === shown(last.data) ? "the same list" : "ANOTHER LIST")

  let right = 0
  for (const message of last.data.filter((m) => m.role !== "system")) {
    const { data, error } = await api("experimental.session.message.get", "--message-id", message.id)
    if (error) { say(h, "GET", message.id, error); continue }
    const bare = { ...data, parts: data.parts.map(summary), ...(data.metadata.delivered && { metadata: { ...data.metadata, delivered: data.metadata.delivered.map((d) => (d.files ? { ...d, files: d.files.map(summary) } : d)) } }) }
    if (shown(bare) === shown(message)) right++
    else { say(h, "GET", message.id, "DIFFERS"); fs.writeFileSync(path.join(OUT, "get-differs.json"), JSON.stringify({ data, message }, null, 1)) }
    for (const part of data.parts) {
      if (part.type === "file") say(h, "  opens", part.filename, part.url.slice(0, 22), part.url.length, "characters, the list says", part.providerMetadata.vibest.size, "bytes")
      if (part.type === "dynamic-tool" && (part.input !== null || part.output || (part.errorText && part.errorText !== "failed"))) say(h, "  opens", part.toolName, JSON.stringify({ input: part.input, output: part.output, errorText: part.errorText }).slice(0, 260))
    }
    for (const file of (data.metadata.delivered ?? []).flatMap((d) => d.files ?? [])) say(h, "  opens sent", file.filename, file.url.slice(0, 22), file.url.length)
  }
  say(h, "RESULT get answers", right, "of", last.data.filter((m) => m.role !== "system").length, "messages as the list has them")
  stop.abort()
  if (/files/.test(process.env.PROMPT)) {
    for (const part of last.data.toReversed().flatMap((each) => each.parts)) {
      if (part.type === "data-vibest-edit") say(h, "EDIT step", JSON.stringify(part.data))
      if (part.type === "data-vibest-idle") say(h, "EDIT turn", JSON.stringify(part.data.files))
    }
    await sh(["git", "add", "-AN", "."])
    say(h, "EDIT git says", JSON.stringify((await sh(["git", "diff", "--numstat"])).out))
  }
  await sh(["vibest", "stop", id])
}
for (const h of process.argv.slice(2)) try { await run(h) } catch (error) { say(h, "FAILED", error?.stack) }
say("END")
process.exit(0)
