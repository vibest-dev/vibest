import fs from "node:fs"

const KIND = process.argv[2]
const HOME = process.env.HOME
const OUT = "/tmp/out"
const began = Date.now()
const LIMIT = 36 * 60000
const say = (...a) => console.log(KIND.padEnd(6), ((Date.now() - began) / 1000).toFixed(1).padStart(7), ...a)
const sh = async (argv, { ms = 90000, env } = {}) => {
  const p = Bun.spawn(argv, { cwd: HOME + "/shop", stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms, env: { ...process.env, ...env } })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const vibest = (argv, more) => sh(["vibest", ...argv], more)
const read = (file) => { try { return fs.readFileSync(file, "utf8") } catch { return "" } }
const late = (ms, status) => fs.writeFileSync("/tmp/delay.json", JSON.stringify(ms === undefined ? [] : [{ match: "listExperiments", ms, status }]))
const hooksOf = (id) => read(OUT + "/hooks.log").split("\n").map((l) => l.split(" ")).filter((l) => l[2] === id).map(([at, event, , process]) => ({ at: Number(at), event, process }))
const turnsOf = (tag) => read(OUT + "/model.log").split("\n").filter((l) => l.includes(tag) && l.includes('"last":"user"')).map((l) => JSON.parse(l)).filter((r) => r.text.includes("Read the project " + tag))
const get = async (id) => { try { return JSON.parse((await vibest(["api", "session.get", "--session-id", id])).out) } catch { return {} } }
const find = (value, name) => { const hit = new RegExp('"' + name + '":("(?:[^"\\\\]|\\\\.)*"|null|\\d+)').exec(JSON.stringify(value)); return hit ? JSON.parse(hit[1]) : undefined }

let count = KIND === "before" ? 100 : 500
let parent
const ended = async (id, more, wait) => {
  const until = Date.now() + wait
  let session = {}
  while (Date.now() < until) {
    await Bun.sleep(700)
    session = await get(id)
    if (more(session)) break
  }
  return session
}
const outcome = (session) => session.session?.execution?.outcome
const executionOf = (session) => session.session?.execution?.executionId

const turn = async (label, id, start, { frames } = {}) => {
  const n = ++count, tag = "number " + n + ".", t0 = Date.now()
  const earlier = id === undefined ? 0 : hooksOf(id).length
  const seen = []
  const past = id === undefined ? undefined : executionOf(await get(id))
  const ran = await start("Read the project " + tag, n)
  id ??= /ses_[0-9A-Za-z]{26}/.exec(ran.out + ran.err)?.[0]
  if (id === undefined) return { label, n, verdict: "NOT RUN", ran }
  const watch = frames && (async () => { let last = ""; while (Date.now() - t0 < 30000) { const s = (await vibest(["read", id])).out; if (s !== last) { seen.push("--- " + (Date.now() - t0) + "\n" + s); last = s } await Bun.sleep(400) } })()
  let session
  const until = Date.now() + 100000
  while (Date.now() < until) {
    await Bun.sleep(700)
    const mine = hooksOf(id).slice(earlier)
    session = await get(id)
    if (mine.some((h) => h.event === "stop") && executionOf(session) !== past && outcome(session)) break
    if (executionOf(session) !== past && outcome(session) === "not_started" && Date.now() - t0 > 62000) break
  }
  await watch
  const mine = hooksOf(id).slice(earlier), asked = turnsOf(tag)
  const kinds = [...new Set(mine.map((h) => h.event))]
  const verdict = asked.length === 0 ? "NEVER ASKED" : mine.length === 0 ? "MISSING" : ["prompt", "guard", "stop"].every((k) => kinds.includes(k)) && outcome(session) === "completed" ? "ok" : "PART"
  const row = { kind: KIND, label, n, id, verdict, outcome: outcome(session), execution: executionOf(session), summary: String(session.session?.execution?.summary ?? "").slice(0, 120), asked: asked.map((a) => Date.parse(a.at) - t0), length: asked.map((a) => a.length), head: asked[0]?.head?.slice(0, 80), hooks: mine.map((h) => h.event + "@" + (h.at - t0)).join(" "), conversation: find(session, "harnessSessionId") }
  fs.appendFileSync(OUT + "/rows.jsonl", JSON.stringify(row) + "\n")
  if (frames || verdict !== "ok") {
    const dir = OUT + "/sessions/" + KIND + "-" + label.replace(/\W+/g, "-") + "-" + verdict + "-" + n
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(dir + "/screen.txt", seen.join("\n") || (await vibest(["read", id])).out)
    fs.writeFileSync(dir + "/session.json", JSON.stringify(session, null, 1))
    for (const f of fs.readdirSync("/tmp/vibest-" + process.getuid(), { withFileTypes: true })) if (f.isFile() && f.name.startsWith(id) && f.name.endsWith(".log")) fs.copyFileSync(f.parentPath + "/" + f.name, dir + "/" + f.name)
  }
  return row
}
const child = (text, n) => vibest(["run", "--harness", "agy", "--title", "Trial " + n, "--", text], { env: { VIBEST_SESSION_ID: parent, VIBEST_PROCESS_ID: "1" } })
const send = (id) => (text) => vibest(["send", id, "--", text], { env: { VIBEST_SESSION_ID: parent, VIBEST_PROCESS_ID: "1" } })
const own = { env: { VIBEST_SESSION_ID: undefined, VIBEST_PROCESS_ID: "1" } }

const results = []
const group = async (label, { times = 4, resumed = false } = {}, rule = []) => {
  const rows = []
  for (let k = 0; k < times && Date.now() - began < LIMIT; k += 4) {
    let made = [0, 1, 2, 3].map(() => undefined)
    if (resumed) {
      late()
      made = await Promise.all(made.map(async (_, i) => { await Bun.sleep(i * 1500); return turn("to resume", undefined, child) }))
      for (const m of made) if (m.id) say("stop", (await vibest(["stop", m.id], { env: { VIBEST_SESSION_ID: parent, VIBEST_PROCESS_ID: "1" } })).out.trim().slice(0, 160))
      await Bun.sleep(3000)
    }
    late(...rule)
    const got = await Promise.all(made.map(async (m, i) => {
      await Bun.sleep(i * 1500)
      return m?.id ? turn(label, m.id, send(m.id), { frames: i === 0 }) : turn(label, undefined, child, { frames: i === 0 })
    }))
    late()
    for (const r of got) {
      rows.push(r); say(JSON.stringify(r))
      if (r.id) await vibest(["archive", r.id, "--yes"], { env: { VIBEST_SESSION_ID: parent, VIBEST_PROCESS_ID: "1" } })
    }
  }
  const kinds = [...new Set(rows.map((r) => r.verdict + " (" + r.outcome + ")"))]
  results.push(KIND.padEnd(7) + label.padEnd(40) + " tried " + rows.length + "  " + kinds.map((v) => v + " " + rows.filter((r) => r.verdict + " (" + r.outcome + ")" === v).length).join("  "))
  say("====", results.at(-1))
}

late()
const root = await vibest(["api", "session.launch", "--harness", "agy", "--runtime", "hc", "--prompt", "Read the project number " + count + "."])
parent = /ses_[0-9A-Za-z]{26}/.exec(root.out + root.err)?.[0]
say("root", parent, root.code, (root.out + root.err).slice(0, 300))
await Bun.sleep(12000)
say("root hooks", hooksOf(parent).map((h) => h.event).join(" "))
const first = await turn("first", undefined, child, { frames: true })
say("FIRST", JSON.stringify(first))
if (KIND === "before") {
  await group("new, flags 10 s late", {}, [10000])
  await group("resumed, flags 4 s late", { resumed: true }, [4000])
} else {
  await group("new, flags at once")
  await group("new, flags 4 s late", {}, [4000])
  await group("new, flags 10 s late", { times: 8 }, [10000])
  await group("resumed, flags at once", { resumed: true })
  await group("resumed, flags 4 s late", { resumed: true, times: 8 }, [4000])
  await group("new, flags refused", {}, [0, 503])
}
await vibest(["archive", parent, "--yes"], own)
console.log("\nRESULTS\n" + results.join("\n"))
