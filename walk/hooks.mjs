import fs from "node:fs"
import path from "node:path"

const HOME = process.env.HOME
const OUT = "/tmp/out"
const SHOP = HOME + "/shop"
const MODEL = "gemini-4-neon-xhigh"
const PLUGIN = HOME + "/.vibest/harnesses/agy"
const PLUGIN_FILES = [PLUGIN + "/vibest", fs.realpathSync(PLUGIN + "/vibest")]
const sleep = Bun.sleep
const began = Date.now()
const say = (...a) => console.log(((Date.now() - began) / 1000).toFixed(1).padStart(7), ...a)
const sh = async (argv, { cwd = SHOP, ms = 90000, env } = {}) => {
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms, env: { ...process.env, ...env } })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const read = (file) => { try { return fs.readFileSync(file, "utf8") } catch { return "" } }
const hooksOf = (id) => read(OUT + "/hooks.log").split("\n").map((l) => l.split(" ")).filter((l) => l[2] === id).map(([at, event]) => ({ at: Number(at), event }))
const askedAt = (tag) => { const l = read(OUT + "/model.log").split("\n").find((x) => x.includes(tag) && x.includes('"last":"user"')); return l && Date.parse(JSON.parse(l).at) }
const slow = (file, ms) => fs.writeFileSync("/tmp/slow", file === undefined ? "" : ["-f", "-qq", "-o", "/dev/null", ...(file.startsWith("/") ? [file] : PLUGIN_FILES.map((d) => d + "/" + file)).flatMap((f) => ["-P", f]), "-e", "trace=openat", "-e", "inject=openat:delay_enter=" + ms * 1000].join(" "))
slow()

const DONE = /It is a small shop/
const TRUST = /Do you trust the contents of this project\?/
const results = []
const rows = []
let count = 0
const newDir = async () => {
  const dir = "/tmp/w/" + ++count
  await sh(["git", "clone", "-q", SHOP, dir], { cwd: "/tmp" })
  return dir
}

const logOf = (home, dir, since) => {
  const at = home + "/.gemini/antigravity-cli/log"
  let names = []
  try { names = fs.readdirSync(at) } catch {}
  return names.map((n) => at + "/" + n).filter((f) => { try { return !fs.lstatSync(f).isSymbolicLink() && fs.statSync(f).birthtimeMs >= since - 50 } catch { return false } }).find((f) => read(f).includes("workspaceDirs=[" + dir + "]"))
}
const stamp = (line) => { const m = /^\w\d{4} (\d\d):(\d\d):(\d\d)\.(\d{3})/.exec(line); if (!m) return; const d = new Date(); d.setHours(+m[1], +m[2], +m[3], +m[4]); return d.getTime() }
const order = (log, t0) => read(log).split("\n").flatMap((l) => {
  const what = /loaded (\d+) named hooks/.exec(l) ? "loaded" + /loaded (\d+)/.exec(l)[1] : /HandleUserInput called/.test(l) ? "input" : /Created conversation/.test(l) ? "conversation" : /Sending user message/.test(l) ? "sent" : /hook/i.test(l) && /^[EW]/.test(l) ? "WARN " + l.slice(30, 200) : undefined
  return what ? [what + "@" + (stamp(l) - t0)] : []
}).join(" ")

const record = (scenario, r) => {
  const bad = r.asked !== undefined && r.hooks.length === 0
  const part = r.asked !== undefined && r.hooks.length > 0 && !(r.hooks.some((h) => h.event === "prompt") && r.hooks.some((h) => h.event === "guard") && r.hooks.some((h) => h.event === "stop"))
  const row = { scenario, verdict: r.asked === undefined ? "NEVER ASKED" : bad ? "MISSING" : part ? "PART" : "ok", ...r, hooks: r.hooks.map((h) => h.event + "@" + (h.at - r.t0)).join(" "), asked: r.asked && r.asked - r.t0 }
  rows.push(row)
  fs.appendFileSync(OUT + "/rows.jsonl", JSON.stringify(row) + "\n")
  const { t0, log, screen, ...shown } = row
  if (row.verdict !== "ok") say(JSON.stringify(shown))
  const nth = rows.filter((x) => x.scenario === scenario && x.verdict === row.verdict).length
  if (nth <= 3) {
    const dir = OUT + "/logs/" + scenario.replace(/\W+/g, "-") + "-" + row.verdict.replace(" ", "-") + "-" + nth
    fs.mkdirSync(dir, { recursive: true })
    if (log) fs.copyFileSync(log, dir + "/agy.log")
    fs.writeFileSync(dir + "/row.json", JSON.stringify(row, null, 1))
    if (screen) fs.writeFileSync(dir + "/screen.txt", screen)
  }
  return row
}

const tmux = (...a) => sh(["tmux", ...a], { cwd: "/tmp" })
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"

// agy as Vibest starts it, without Vibest: the same arguments, the plugin and its hook.sh, whose vibest is a stub.
fs.writeFileSync("/tmp/stub", "#!/bin/sh\ncat >/dev/null\necho '{\"decision\":\"allow\"}'\n", { mode: 0o755 })
const direct = async (scenario, { home = HOME, dir, typed = false, typedAfter = 0, trustAfter = 0, wait = 25000, second = false } = {}) => {
  dir ??= await newDir()
  const n = ++count
  const id = "trial-" + n
  const tag = "number " + n + "."
  const text = "Read the project " + tag
  const argv = ["agy", "--dangerously-skip-permissions", "--settings", '{"allowNonWorkspaceAccess":true}', "--model", MODEL, ...(typed ? [] : ["--prompt-interactive", text])]
  const env = { HOME: home, VIBEST_SESSION_ID: id, VIBEST_PROCESS_ID: "1", VIBEST_CLI_PATH: "/tmp/stub", VIBEST_HOME: HOME + "/.vibest" }
  const t0 = Date.now()
  await tmux("new-session", "-d", "-x", "150", "-y", "50", "-s", id, "-c", dir, "env " + Object.entries(env).map(([k, v]) => k + "=" + quote(v)).join(" ") + " " + argv.map(quote).join(" "))
  let screen = "", trust, entered, answered
  while (Date.now() - t0 < wait + (typed ? 6000 + typedAfter : 0)) {
    await sleep(250)
    screen = (await tmux("capture-pane", "-p", "-t", id)).out
    if (TRUST.test(screen) && /> Yes, I trust/.test(screen)) { trust ??= Date.now(); if (Date.now() - trust >= trustAfter) await tmux("send-keys", "-t", id, "Enter"); continue }
    if (typed && !entered && /\? for shortcuts/.test(screen)) { entered = Date.now(); await sleep(typedAfter); await tmux("send-keys", "-t", id, "-l", text); await sleep(200); await tmux("send-keys", "-t", id, "Enter") }
    if (DONE.test(screen)) { answered = Date.now(); await sleep(700); if (hooksOf(id).some((h) => h.event === "stop") || Date.now() - answered > 0 && hooksOf(id).length === 0) { await sleep(800); break } }
  }
  const hooks = hooksOf(id)
  let later
  if (second && answered) {
    await tmux("send-keys", "-t", id, "-l", "Read the project a second time, " + tag); await sleep(200); await tmux("send-keys", "-t", id, "Enter"); await sleep(6000)
    later = hooksOf(id).slice(hooks.length).map((h) => h.event).join(" ") || "none"
    screen = (await tmux("capture-pane", "-p", "-t", id)).out
  }
  const log = logOf(home, dir, t0)
  const asked = askedAt("Read the project " + tag)
  await tmux("kill-session", "-t", id)
  return record(scenario, { t0, trust: trust && trust - t0, asked, hooks, answered: answered && answered - t0, later, order: log && order(log, t0), log, screen })
}

const vibest = (argv, more) => sh(["vibest", ...argv], more)
let parent
const viaVibest = async (scenario, { whole = false, keep = false, child = false } = {}) => {
  const cwd = SHOP
  const n = ++count
  const tag = "number " + n + "."
  const t0 = Date.now()
  let ran
  const running = vibest(child ? ["run", "--harness", "agy", "--model", MODEL, "--title", "Trial " + n, "--", "Read the project " + tag] : ["api", "session.launch", "--harness", "agy", "--model", MODEL, "--runtime", "hc", "--prompt", "Read the project " + tag], { cwd, ms: 120000, env: child ? { VIBEST_SESSION_ID: parent, VIBEST_PROCESS_ID: "1" } : {} }).then((r) => { ran = { ...r, took: Date.now() - t0 }; return ran })
  let id, asked
  while (Date.now() - t0 < 45000) {
    await sleep(300)
    asked = askedAt("Read the project " + tag)
    id ??= /ses_[0-9A-Za-z]{26}/.exec((ran?.out ?? "") + (ran?.err ?? ""))?.[0]
    if (ran && !id) break
    if (id && hooksOf(id).some((h) => h.event === "stop")) break
    if (asked && Date.now() - asked > 9000) break
  }
  if (whole || !id) await running
  id ??= /ses_[0-9A-Za-z]{26}/.exec((ran?.out ?? "") + (ran?.err ?? ""))?.[0]
  if (!id) { const l = await vibest(["ls", "--stopped", "--all"]); try { id = JSON.parse(l.out).data.find((s) => JSON.stringify(s).includes(tag))?.sessionId } catch {} }
  if (id && !whole) await sleep(1200)
  if (whole) await sleep(Math.max(0, 66000 - (Date.now() - t0)))
  const session = id && JSON.parse((await vibest(["api", "session.get", "--session-id", id])).out || "{}")
  const directory = JSON.stringify(session ?? {}).match(/"directory":"([^"]+)"/)?.[1]
  const said = JSON.stringify(session ?? {}).match(/did not start working[^"]*/)?.[0]
  const row = record(scenario, { t0, asked, hooks: id ? hooksOf(id) : [], id, harnessSessionId: JSON.stringify(session ?? {}).match(/"harnessSessionId":("[^"]*"|null)/)?.[1], took: ran?.took, code: ran?.code, said: said?.slice(0, 200), order: directory && order(logOf(HOME, directory, t0) ?? "", t0), log: directory && logOf(HOME, directory, t0), screen: !id ? JSON.stringify(ran) : (await vibest(["read", id])).out + "\n" + JSON.stringify(session, null, 1) + "\n" + JSON.stringify(ran) })
  if (keep) parent = id
  if (id && !keep) await vibest(["archive", id, "--yes"], { ms: 30000 })
  return row
}

const LIMIT = 53 * 60000
const scenario = async (name, times, one, together = 1, starts = together) => {
  const at = Date.now()
  for (let n = 0; n < times; n += together) {
    if (Date.now() - began > LIMIT) { say("no time left for", name); break }
    if (rows.filter((r) => r.scenario === name && r.verdict === "NEVER ASKED").length >= 3) { say("given up", name); break }
    try { await Promise.all(Array.from({ length: starts }, () => one(name))) } catch (error) { say(name, "FAILED", String(error?.stack ?? error).slice(0, 400)) }
  }
  const mine = rows.filter((r) => r.scenario === name)
  const by = (v) => mine.filter((r) => r.verdict === v).length
  const line = name.padEnd(62) + " tried " + mine.length + "  MISSING " + by("MISSING") + "  part " + by("PART") + "  ok " + by("ok") + "  never asked " + by("NEVER ASKED") + "  (" + Math.round((Date.now() - at) / 1000) + " s)"
  results.push(line); say("====", line)
  const sample = mine.find((r) => r.verdict === "ok"); if (sample) say("     e.g. trust", sample.trust, "asked", sample.asked, "hooks", sample.hooks, "|", sample.order)
  fs.writeFileSync(OUT + "/results.txt", results.join("\n") + "\n")
}
const busy = async (n, work) => {
  const loops = Array.from({ length: n }, () => Bun.spawn(["sh", "-c", "while :; do :; done"]))
  try { return await work() } finally { for (const p of loops) p.kill(9) }
}
const besideModels = async (work) => {
  let on = true, runs = 0
  const loop = (async () => { while (on) { await sh(["agy", "--output-format", "json", "models"], { cwd: HOME, ms: 30000 }); runs++ } })()
  try { return await work() } finally { on = false; await loop }
}

fs.mkdirSync("/tmp/w", { recursive: true })
// A person sets agy up once: looks and trust.
await sh(["hc", "run", "--bg", "--keep", "--name", "agy0"])
await sh(["hc", "send", "agy0", "cd " + SHOP + " && agy"])
for (let n = 0; n < 14; n++) {
  await sleep(3000)
  const seen = (await sh(["hc", "read", "agy0"])).out
  if (/\? for shortcuts/i.test(seen)) break
  await sh(["hc", "keys", "agy0", /enter Toggle/i.test(seen) ? "down" : />\s+Previous/.test(seen) ? "right" : "enter"])
}
await sh(["hc", "send", "--force", "agy0", "/exit"])
const m = Date.now(); const listed = await sh(["agy", "--output-format", "json", "models"], { cwd: HOME }); say("agy models took", Date.now() - m, "ms, has the model:", listed.out.includes(MODEL))
await viaVibest("vibest: the one that stays", { keep: true })
const child = (name) => viaVibest(name, { child: true })
say("one through vibest", JSON.stringify((({ log, screen, ...r }) => r)(await child("vibest run: first"))))

const shown = (r) => { const { log, screen, t0, ...rest } = r; return JSON.stringify(rest) }
const policy = (r) => read(r.log ?? "").split("\n").filter((l) => /Plugin Policy|loaded \d+ named/.test(l)).map((l) => l.replace(/^\w\d{4} (\S+)\s+\d+ \S+ /, "$1 ")).join("\n        ")
const look = async (label, more = {}) => { const r = await direct(label, { second: true, wait: 30000, ...more }); say("LOOK", shown(r) + "\n        " + policy(r)); return r }
const ADMIN = "/etc/antigravity/admin_settings.json"
const admin = async (value) => value === undefined
  ? sh(["sudo", "mv", "-f", ADMIN, "/tmp/admin_settings.old"])
  : (fs.writeFileSync("/tmp/admin_settings.json", JSON.stringify(value)), await sh(["sudo", "install", "-D", "-m", "644", "/tmp/admin_settings.json", ADMIN]))
const GLOBAL = HOME + "/.gemini/config/hooks.json"
const asGlobal = () => fs.writeFileSync(GLOBAL, read(PLUGIN + "/vibest/hooks.json").replaceAll("./hook.sh", PLUGIN_FILES[1] + "/hook.sh"))
const touched = async (label) => {
  await sh(["strace", "-f", "-qq", "-e", "trace=file", "-o", "/tmp/files.txt", process.env.AGY_REAL, "--output-format", "json", "models"], { cwd: HOME })
  const seen = [...new Set(read("/tmp/files.txt").split("\n").filter((l) => /polic|marker/i.test(l)).map((l) => l.replace(/^\d+ /, "")))]
  say("FILES", label, "\n        " + seen.slice(0, 40).join("\n        "))
  return [...new Set(seen.flatMap((l) => [...l.matchAll(/"(\/[^"]*polic[^"]*)"/gi)].map((m) => m[1])))]
}

await scenario("vibest run: two at once", 20, child, 2)
say(JSON.stringify(rows.filter((r) => r.verdict === "NEVER ASKED").map((r) => r.said ?? r.screen).slice(0, 2)))

const places = await touched("with nothing set")
say("PLACES", JSON.stringify(places))
await admin({ pluginControls: { pluginsDisabled: true } })
await touched("plugins off")
await look("plugins off by the administrator's file")
for (const args of [["plugin", "list"], ["plugin", "list", "--output-format", "json"], ["--output-format", "json", "plugin", "list"]]) { const r = await sh(["agy", ...args]); say("agy", args.join(" "), r.code, (r.out + r.err).slice(0, 700)) }
await scenario("agy: plugins off by the administrator's file", 5, direct)
asGlobal()
await look("plugins off, hooks in ~/.gemini/config/hooks.json")
await scenario("agy: plugins off, hooks in ~/.gemini/config/hooks.json", 5, direct)
fs.rmSync(GLOBAL)
const whole = await viaVibest("vibest run: plugins off by the administrator's file", { whole: true, child: true })
say("VIBEST", shown(whole)); say(read(OUT + "/vibestd-tail") || read(HOME + "/.vibest/vibestd.log").split("\n").filter((l) => l.includes(whole.id)).slice(-12).join("\n").slice(0, 3000))
await admin()
await touched("after it is gone again")
await look("the first start after the file is gone")
await look("the second start after the file is gone")

const spots = [...new Set([...places, ...await touched("before a bad marker")])]
for (const spot of spots) {
  say("SPOT", spot, (await sh(["ls", "-laR", spot])).out.slice(0, 800))
  try {
    if (!fs.existsSync(spot)) fs.mkdirSync(spot, { recursive: true })
    if (fs.statSync(spot).isDirectory()) for (const name of ["marker", "marker.json", "0123456789abcdef.json"]) fs.writeFileSync(spot + "/" + name, "not json")
    else fs.writeFileSync(spot, "not json")
  } catch (error) { say(String(error)) }
}
await look("an unreadable marker")
await scenario("agy: an unreadable marker", 10, (name) => direct(name, { second: true }))
await scenario("agy: an unreadable marker, folder trusted before", 5, (name) => direct(name, { dir: SHOP, second: true }))
asGlobal()
await scenario("agy: an unreadable marker, hooks in ~/.gemini/config/hooks.json", 5, direct)
fs.rmSync(GLOBAL)
await scenario("vibest run: an unreadable marker", 3, child)
for (const spot of spots) say("SPOT after", spot, (await sh(["ls", "-laR", spot])).out.slice(0, 800))
console.log("\nRESULTS\n" + results.join("\n"))
