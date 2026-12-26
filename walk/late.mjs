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
const rules = (list) => fs.writeFileSync("/tmp/delay.json", JSON.stringify(list))
let always = []
const late = (match, ms, status) => rules([...(match === undefined ? [] : [{ match, ms, status }]), ...always])
const turnOf = (n) => requests(began).find((r) => r.trial === n)
late()
const hooksOf = (id) => read(OUT + "/hooks.log").split("\n").map((l) => l.split(" ")).filter((l) => l[2] === id).map(([at, event]) => ({ at: Number(at), event }))
const requests = (since) => read(OUT + "/google.log").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => (r.at ?? 0) >= since)
fs.writeFileSync("/tmp/stub", "#!/bin/sh\ncat >/dev/null\necho '{\"decision\":\"allow\"}'\n", { mode: 0o755 })
fs.mkdirSync("/tmp/w", { recursive: true })

const stamp = (line) => { const m = /^\w(\d\d)(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3})/.exec(line); return m ? Date.UTC(new Date().getUTCFullYear(), m[1] - 1, m[2], m[3], m[4], m[5], m[6]) : undefined }
const STEPS = [["held", /plugins start disabled: true/], ["policy", /\[Plugin Policy\] \S+ \(\S+\) -> /], ["loaded", /loaded (\d+) named hooks/], ["input", /HandleUserInput called/], ["conversation", /Created conversation/], ["sent", /Sending user message/], ["auth", /authenticated via/], ["gaveup", /Timed out waiting for experiments/], ["flags", /Experiments refreshed after login/], ["noflags", /Failed to refresh experiments/], ["cycle", /SetCycleMode called/]]
const steps = (log, t0) => read(log).split("\n").flatMap((l) => STEPS.filter(([, p]) => p.test(l)).map(([name]) => ({ name: name + (name === "loaded" ? /loaded (\d+)/.exec(l)[1] : ""), at: stamp(l) - t0 })))
const logsOf = (home, dir) => {
  const at = home + "/.gemini/antigravity-cli/log"
  try { return fs.readdirSync(at).map((n) => at + "/" + n).filter((f) => !fs.lstatSync(f).isSymbolicLink() && read(f).includes("workspaceDirs=[" + dir + "]")) } catch { return [] }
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
const start = async (mode, { how = "argument", wait = 60000, frames = false, of } = {}) => {
  const n = ++count, id = "trial-" + n, dir = of?.dir ?? "/tmp/w/" + n
  if (!of) await sh(["git", "clone", "-q", SHOP, dir])
  const earlier = new Set(of ? logsOf(mode.home, dir) : [])
  const text = "Read the project number " + n + "."
  const argv = ["agy", ...(of ? ["--conversation", of.conversation] : []), "--dangerously-skip-permissions", "--settings", '{"allowNonWorkspaceAccess":true}', "--model", MODEL, ...(how === "argument" ? ["--prompt-interactive", text] : [])]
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
    log ??= logsOf(mode.home, dir).find((f) => !earlier.has(f))
    order = log ? steps(log, t0) : []
    if (/\? for shortcuts/.test(screen)) box ??= Date.now() - t0
    if (typed === undefined && box !== undefined && (how === "ready" || (how === "flags" && order.some((s) => s.name === "flags")))) { typed = Date.now() - t0; await type(text) }
    sent ??= order.find((s) => s.name === "sent")?.at
    const turn = sent === undefined ? undefined : turnOf(n)
    if (turn && Date.now() - turn.at > 5000) break
    if (sent !== undefined && Date.now() - t0 > sent + 30000) break
    if (sent !== undefined && hooksOf(id).some((h) => h.event === "stop")) break
  }
  const hooks = hooksOf(id)
  let later
  if (sent !== undefined && hooks.length === 0) { await type("Read the project a second time."); await sleep(6000); later = hooksOf(id).map((h) => h.event).join(" ") || "none"; screen = (await tmux("capture-pane", "-p", "-t", id)).out }
  order = log ? steps(log, t0) : []
  await tmux("kill-session", "-t", id)
  const first = (name) => order.find((s) => s.name === name)?.at
  return { n, t0, dir, conversationId: /Created conversation ([0-9a-f-]{36})/.exec(read(log ?? ""))?.[1], mode: mode.name, how, verdict: sent === undefined ? "NOT SENT" : hooks.length === 0 ? (turnOf(n) ? "MISSING" : "NO TURN") : hooks[0].event === "prompt" ? "ok" : "PART", trust, box, typed, input: first("input"), gaveup: first("gaveup"), flags: first("flags"), noflags: first("noflags"), cycle: first("cycle"), conversation: first("conversation"), sent, hooks: hooks.map((h) => h.event + "@" + (h.at - t0)).join(" "), later, order: order.map((s) => s.name + "@" + s.at).join(" "), log, screen, seen }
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
const mode = { name: "token", home: homeOf("token", {}, { ".gemini/antigravity-cli/antigravity-oauth-token": token }), env: { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true" } }

const results = []
const group = async (label, options, { resumed = false, times = 8 } = {}, rule) => {
  const rows = []
  for (let n = 0; n < times && Date.now() - began < LIMIT; n += 4) {
    let made = [0, 1, 2, 3].map(() => undefined)
    if (resumed) {
      late()
      made = await Promise.all(made.map(async (_, k) => { await sleep(k * 1300); return start(mode) }))
    }
    late(...(rule ?? []))
    rows.push(...await Promise.all(made.map(async (first, k) => {
      await sleep(k * 1300)
      if (resumed && !first.conversationId) return { ...first, verdict: "NO CONVERSATION" }
      return start(mode, { ...options, frames: k === 0, ...(first && { of: { dir: first.dir, conversation: first.conversationId } }) })
    })))
    late()
  }
  const kinds = [...new Set(rows.map((r) => r.verdict))]
  results.push(label.padEnd(62) + " tried " + rows.length + "  " + kinds.map((v) => v + " " + rows.filter((r) => r.verdict === v).length).join("  ") + "  second message: " + [...new Set(rows.filter((r) => r.later).map((r) => r.later))].join(" | "))
  say("====", results.at(-1))
  for (const r of rows) fs.appendFileSync(OUT + "/rows.jsonl", JSON.stringify({ label, ...JSON.parse(brief(r)) }) + "\n")
  for (const v of kinds) { const r = rows.find((x) => x.verdict === v && x.seen.length) ?? rows.find((x) => x.verdict === v); keep(label + " " + v, r); say("     e.g.", brief(r)) }
}
const look = await start(mode, { frames: true })
keep("look", look); say("LOOK", brief(look)); say("SCREEN\n" + look.screen.replace(/\n{2,}/g, "\n").slice(0, 1500))
const F = "listExperiments"
await group("new, argument, flags at once", {}, { times: 4 })
await group("resumed, argument, flags at once", {}, { resumed: true })
await group("resumed, argument, flags 4 s late", {}, { resumed: true }, [F, 4000])
await group("resumed, typed at the box, flags 4 s late", { how: "ready" }, { resumed: true }, [F, 4000])
await group("resumed, typed after the flags, flags 4 s late", { how: "flags" }, { resumed: true }, [F, 4000])
await group("new, argument, flags 4 s late", {}, {}, [F, 4000])
await group("new, argument, flags 10 s late", {}, {}, [F, 10000])
await group("new, typed after the flags, flags 10 s late", { how: "flags" }, {}, [F, 10000])
await group("new, argument, flags refused", {}, { times: 4 }, [F, 0, 503])
console.log("\nRESULTS\n" + results.join("\n"))
