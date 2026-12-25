import fs from "node:fs"

const HOME = process.env.HOME
const OUT = "/tmp/out"
const SHOP = HOME + "/shop"
const MODEL = "gemini-4-neon-xhigh"
const sleep = Bun.sleep
const began = Date.now()
const LIMIT = 58 * 60000
const say = (...a) => console.log(((Date.now() - began) / 1000).toFixed(1).padStart(7), ...a)
const sh = async (argv, { cwd = "/tmp", ms = 90000, env } = {}) => {
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: ms, env: { ...process.env, ...env } })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { out, err, code }
}
const read = (file) => { try { return fs.readFileSync(file, "utf8") } catch { return "" } }
const tmux = (...a) => sh(["tmux", ...a])
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'"
const late = (match, ms) => fs.writeFileSync("/tmp/delay.json", JSON.stringify(match === undefined ? {} : { match, ms }))
late()
const hooksOf = (id) => read(OUT + "/hooks.log").split("\n").map((l) => l.split(" ")).filter((l) => l[2] === id).map(([at, event]) => ({ at: Number(at), event }))
const requests = (since) => read(OUT + "/google.log").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => (r.at ?? 0) >= since)
fs.writeFileSync("/tmp/stub", "#!/bin/sh\ncat >/dev/null\necho '{\"decision\":\"allow\"}'\n", { mode: 0o755 })
fs.mkdirSync("/tmp/w", { recursive: true })

const stamp = (line) => { const m = /^\w(\d\d)(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3})/.exec(line); return m ? Date.UTC(new Date().getUTCFullYear(), m[1] - 1, m[2], m[3], m[4], m[5], m[6]) : undefined }
const STEPS = [["held", /plugins start disabled: true/], ["policy", /\[Plugin Policy\] \S+ \(\S+\) -> /], ["loaded", /loaded (\d+) named hooks/], ["input", /HandleUserInput called/], ["conversation", /Created conversation/], ["sent", /Sending user message/], ["auth", /authenticated via/]]
const steps = (log, t0) => read(log).split("\n").flatMap((l) => STEPS.filter(([, p]) => p.test(l)).map(([name]) => ({ name: name + (name === "loaded" ? /loaded (\d+)/.exec(l)[1] : ""), at: stamp(l) - t0 })))
const logOf = (home, dir) => {
  const at = home + "/.gemini/antigravity-cli/log"
  try { return fs.readdirSync(at).map((n) => at + "/" + n).find((f) => !fs.lstatSync(f).isSymbolicLink() && read(f).includes("workspaceDirs=[" + dir + "]")) } catch { return undefined }
}

const settingsOf = (home) => home + "/.gemini/antigravity-cli/settings.json"
const homeOf = (name, settings, more = {}) => {
  const home = "/tmp/homes/" + name
  fs.mkdirSync(home + "/.gemini/antigravity-cli/cache", { recursive: true }); fs.mkdirSync(home + "/.gemini/config", { recursive: true })
  for (const f of ["config/plugins.json", "antigravity-cli/cache/onboarding.json"]) fs.copyFileSync(HOME + "/.gemini/" + f, home + "/.gemini/" + f)
  fs.writeFileSync(settingsOf(home), JSON.stringify(settings))
  for (const [file, text] of Object.entries(more)) { fs.mkdirSync((home + "/" + file).replace(/\/[^/]*$/, ""), { recursive: true }); fs.writeFileSync(home + "/" + file, text, { mode: 0o600 }) }
  return home
}

let count = 0
// how: "argument" gives the message with --prompt-interactive, "ready" types it when the program shows its box,
// "policy" types it one second after the step of the policy.
const start = async (mode, { how = "argument", wait = 40000, frames = false } = {}) => {
  const n = ++count, id = "trial-" + n, dir = "/tmp/w/" + n
  await sh(["git", "clone", "-q", SHOP, dir])
  const text = "Read the project number " + n + "."
  const argv = ["agy", "--dangerously-skip-permissions", "--settings", '{"allowNonWorkspaceAccess":true}', "--model", MODEL, ...(how === "argument" ? ["--prompt-interactive", text] : [])]
  const env = { HOME: mode.home, VIBEST_SESSION_ID: id, VIBEST_PROCESS_ID: "1", VIBEST_CLI_PATH: "/tmp/stub", VIBEST_HOME: HOME + "/.vibest", ...mode.env }
  const t0 = Date.now()
  await tmux("new-session", "-d", "-x", "150", "-y", "50", "-s", id, "-c", dir, "env -u GEMINI_API_KEY -u GOOGLE_GEMINI_BASE_URL " + Object.entries(env).map(([k, v]) => k + "=" + quote(v)).join(" ") + " " + argv.map(quote).join(" ") + "; echo ENDED $?; sleep 100")
  const type = async (words) => { await tmux("send-keys", "-t", id, "-l", words); await sleep(200); await tmux("send-keys", "-t", id, "Enter") }
  let screen = "", trust, box, typed, log, sent, order = [], seen = []
  while (Date.now() - t0 < wait) {
    await sleep(250)
    const now = (await tmux("capture-pane", "-p", "-t", id)).out
    if (frames && now !== screen) seen.push("--- " + (Date.now() - t0) + "\n" + now.replace(/\n{3,}/g, "\n\n"))
    screen = now
    if (/Do you trust the contents/.test(screen) && /> Yes, I trust/.test(screen)) { trust ??= Date.now() - t0; await tmux("send-keys", "-t", id, "Enter"); continue }
    if (/ENDED \d/.test(screen)) break
    log ??= logOf(mode.home, dir)
    order = log ? steps(log, t0) : []
    if (/\? for shortcuts/.test(screen)) box ??= Date.now() - t0
    if (typed === undefined && box !== undefined && (how === "ready" || (how === "policy" && order.some((s) => s.name === "policy") && Date.now() - t0 - order.find((s) => s.name === "policy").at > 1000))) { typed = Date.now() - t0; await type(text) }
    sent ??= order.find((s) => s.name === "sent")?.at
    if (sent !== undefined && Date.now() - t0 > sent + 6000) break
    if (sent !== undefined && hooksOf(id).some((h) => h.event === "stop")) break
  }
  const hooks = hooksOf(id)
  let later
  if (sent !== undefined && hooks.length === 0) { await type("Read the project a second time."); await sleep(6000); later = hooksOf(id).map((h) => h.event).join(" ") || "none"; screen = (await tmux("capture-pane", "-p", "-t", id)).out }
  order = log ? steps(log, t0) : []
  await tmux("kill-session", "-t", id)
  const first = (name) => order.find((s) => s.name === name)?.at
  return { n, t0, mode: mode.name, how, verdict: sent === undefined ? "NOT SENT" : hooks.length === 0 ? "MISSING" : hooks[0].event === "prompt" ? "ok" : "PART", trust, box, typed, policy: first("policy"), conversation: first("conversation"), sent, hooks: hooks.map((h) => h.event + "@" + (h.at - t0)).join(" "), later, order: order.map((s) => s.name + "@" + s.at).join(" "), log, screen, seen }
}
const keep = (label, r) => {
  const dir = OUT + "/policy/" + label.replace(/\W+/g, "-")
  fs.mkdirSync(dir, { recursive: true })
  if (r.log) fs.copyFileSync(r.log, dir + "/agy.log")
  fs.writeFileSync(dir + "/screen.txt", r.seen.length ? r.seen.join("\n") : r.screen)
  fs.writeFileSync(dir + "/requests.json", requests(r.t0).map((q) => JSON.stringify(q)).join("\n"))
}
const brief = ({ log, screen, seen, t0, ...r }) => JSON.stringify(r)

const token = JSON.stringify({ token: { access_token: "scripted", token_type: "Bearer", refresh_token: "scripted", expiry: "2099-01-01T00:00:00Z" }, auth_method: "consumer" })
const adc = JSON.stringify({ type: "authorized_user", client_id: "scripted", client_secret: "scripted", refresh_token: "scripted", quota_project_id: "scripted-project" })
const project = { GOOGLE_CLOUD_PROJECT: "scripted-project", GOOGLE_CLOUD_LOCATION: "global" }
const files = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true" }
const T = ".gemini/antigravity-cli/"
const modes = [
  { name: "adc", home: homeOf("adc", {}, { ".config/gcloud/application_default_credentials.json": adc }), env: { AGY_ADC_AUTH: "true", GOOGLE_APPLICATION_CREDENTIALS: "/tmp/homes/adc/.config/gcloud/application_default_credentials.json", ...project } },
  { name: "token", home: homeOf("token", {}, { [T + "antigravity-oauth-token"]: token }), env: files },
  { name: "token of all names", home: homeOf("tokens", {}, Object.fromEntries(["antigravity-oauth-token", "antigravity-oauth-token-unified", "jetski-standalone-oauth-token", "jetski-standalone-oauth-token-unified", "oauth_creds.json"].map((f) => [T + f, token]))), env: files },
]

const fit = []
for (const mode of modes) {
  await sh(["strace", "-f", "-qq", "-e", "trace=file", "-o", "/tmp/files.txt", process.env.AGY_REAL, "--output-format", "json", "models"], { cwd: mode.home, ms: 40000, env: { HOME: mode.home, GEMINI_API_KEY: "", GOOGLE_GEMINI_BASE_URL: "", ...mode.env } }).then((r) => say("MODELS", mode.name, r.code, (r.out + r.err).slice(0, 500)))
  say("FILES", [...new Set([...read("/tmp/files.txt").matchAll(/"([^"]*(?:token|oauth|cred|secret|marker|polic)[^"]*)"[^=]*= (-1 \w+|\d+)/gi)].map((m) => m[1] + " " + m[2]))].slice(0, 40).join("\n        "))
  const at = Date.now()
  const r = await start(mode, { frames: true })
  keep("look " + mode.name, r)
  say("LOOK", brief(r)); say("SCREEN\n" + r.screen.replace(/\n{2,}/g, "\n").slice(0, 1800))
  const asked = [...new Set(requests(r.t0).map((q) => q.host + q.path.split("?")[0] + " " + q.type))]
  say("REQUESTS\n        " + asked.join("\n        "))
  if (r.sent === undefined || r.policy === undefined || r.verdict !== "ok") { say("NOT FIT", mode.name, Date.now() - at); continue }
  const table = []
  for (const path of [...new Set(requests(r.t0).map((q) => q.path?.split("?")[0]).filter((p) => p && !/enerateContent|record|play|\/log$/.test(p))), "googleapis.com"]) {
    late(path, 6000)
    const d = await start(mode, { frames: true })
    late()
    keep("late " + mode.name + " " + path, d)
    table.push({ path, policy: d.policy, conversation: d.conversation, sent: d.sent, verdict: d.verdict, d })
    say("LATE 6 s", path, brief(d))
  }
  fit.push({ mode, table })
}

const pairs = fit.flatMap(({ mode, table }) => table.filter((t) => t.policy > 5000).map((t) => ({ mode, ...t })))
// The path that shows the order of the bad start comes first: conversation, policy, first message.
pairs.sort((a, b) => (a.path === "googleapis.com") - (b.path === "googleapis.com") || (b.verdict === "MISSING") - (a.verdict === "MISSING") || (b.conversation < b.policy) - (a.conversation < a.policy) || /Admin/.test(b.path) - /Admin/.test(a.path))
say("PAIRS", JSON.stringify(pairs.map(({ mode, d, ...p }) => ({ mode: mode.name, ...p }))))

const results = []
const count20 = async (label, mode, options, times = 20) => {
  const rows = []
  for (let n = 0; n < times && Date.now() - began < LIMIT; n += 4) rows.push(...await Promise.all([0, 1, 2, 3].map(async (k) => { await sleep(k * 1300); return start(mode, options) })))
  const by = (v) => rows.filter((r) => r.verdict === v).length
  const middle = (name) => rows.map((r) => r[name]).filter((x) => x !== undefined).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
  results.push(label.padEnd(70) + " tried " + rows.length + "  MISSING " + by("MISSING") + "  part " + by("PART") + "  ok " + by("ok") + "  not sent " + by("NOT SENT") + "  | middle: box " + middle("box") + " policy " + middle("policy") + " conversation " + middle("conversation") + " sent " + middle("sent"))
  say("====", results.at(-1))
  for (const r of rows) fs.appendFileSync(OUT + "/policy-rows.jsonl", JSON.stringify({ label, ...JSON.parse(brief(r)) }) + "\n")
  for (const v of ["MISSING", "PART", "ok", "NOT SENT"]) { const r = rows.find((x) => x.verdict === v); if (r) { keep(label + " " + v, r); say("     e.g.", brief(r)) } }
}
for (const { mode, path } of pairs.slice(0, 2)) {
  const at = (what) => mode.name + ", " + path.split("/").at(-1) + " " + what
  late(); await count20(at("at once, argument"), mode, {})
  late(); await count20(at("at once, typed when ready"), mode, { how: "ready" }, 8)
  for (const ms of [3000, 8000, 12000]) for (const how of ["argument", "ready", "policy"]) { late(path, ms); await count20(at(ms + " ms late, " + how), mode, { how, wait: 40000 + ms }) }
}
late()
console.log("\nRESULTS\n" + results.join("\n"))
