// Round 53 Android speed walk: light & heavy paired cold launch, 1,064-msg chat open/scroll/send, switching, 100 sessions in Projects->shop.
import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const APK = process.env.APK
const PICS = path.join(OUT, "pics")
const APP = "dev.vibest.mobile"
const SHOP = path.join(process.env.HOME, "shop")
const VIBEST = path.join(process.cwd(), "packages/cli/dist/vibest")
const sleep = timers.setTimeout
fs.mkdirSync(PICS, { recursive: true })

const sh = (command, args, options = {}) =>
  new Promise((resolve) => {
    const t0 = performance.now()
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", timeout: 120_000, maxBuffer: 64 << 20, ...options },
      (error, stdout, stderr) =>
        resolve({
          ok: error === null,
          code: error?.code ?? 0,
          stdout: stdout ?? "",
          stderr: stderr ?? "",
          out: `${stdout ?? ""}${stderr ?? ""}`.trim(),
          ms: Math.round(performance.now() - t0),
        }),
    )
  })

const adb = (...args) => sh("adb", args)
const say = (...words) => console.log(new Date().toISOString().slice(11, 19), ...words)

const decodeXml = (s) =>
  s.replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'")

const parseNodes = (xml) => {
  const nodes = []
  const re = /<node\s+([^>]+?)\/?>/g
  let m
  while ((m = re.exec(xml))) {
    const attrs = m[1]
    const get = (name) => {
      const am = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)
      return am ? decodeXml(am[1]) : ""
    }
    const bm = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(get("bounds"))
    nodes.push({
      text: get("text"),
      desc: get("content-desc"),
      rid: get("resource-id").replace(/^.*:id\//, ""),
      cls: get("class"),
      pkg: get("package"),
      clickable: get("clickable") === "true",
      enabled: get("enabled") !== "false",
      bounds: bm ? [Number(bm[1]), Number(bm[2]), Number(bm[3]), Number(bm[4])] : null,
    })
  }
  return nodes
}

const dumpUI = async () => {
  await adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
  const res = await adb("shell", "cat", "/sdcard/ui.xml")
  return parseNodes(res.stdout)
}

const redact = (s) => String(s).replace(/link=[^\s"']+/g, "link=<REDACTED>").replace(/vbi1_\S+/g, "vbi1_<REDACTED>")
const txt = (n) => `${n.text} ${n.desc}`.trim()
const hasExact = (n, re) => re.test(n.text.trim()) || re.test(n.desc.trim())

const textsOf = (nodes) =>
  nodes
    .filter((n) => n.pkg === APP && (n.text || n.desc || n.rid))
    .map((n) => ({
      text: redact(n.text),
      desc: redact(n.desc),
      rid: n.rid,
      cls: n.cls.split(".").at(-1),
      clickable: n.clickable,
      enabled: n.enabled,
      bounds: n.bounds,
    }))

const uiLog = []
const timings = {}
const notes = []
const note = (label, value) => {
  say(`NOTE ${label}: ${JSON.stringify(value)}`)
  notes.push({ at: new Date().toISOString(), label, value })
}

const snap = async (name) => {
  await sleep(400)
  const file = path.join(PICS, `${name}.png`)
  await sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`])
  const nodes = await dumpUI()
  uiLog.push({ name, items: textsOf(nodes) })
  say(`snap ${name} (${nodes.filter((n) => n.pkg === APP).length} nodes)`)
  return nodes
}

const findNode = (nodes, pred) => nodes.find((n) => n.pkg === APP && n.bounds && pred(n))
const center = (b) => [Math.round((b[0] + b[2]) / 2), Math.round((b[1] + b[3]) / 2)]

const tapNode = async (node, label = "") => {
  if (!node?.bounds) throw new Error(`Missing node for tap: ${label}`)
  const [x, y] = center(node.bounds)
  say(`tap ${label || node.text || node.desc || node.rid} at ${x},${y}`)
  const t0 = performance.now()
  await adb("shell", "input", "tap", String(x), String(y))
  return t0
}

const waitFor = async (pred, timeoutMs = 35_000, label = "condition", intervalMs = 600) => {
  const start = performance.now()
  while (performance.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    const hit = findNode(nodes, pred)
    if (hit) return { hit, nodes, ms: Math.round(performance.now() - start) }
    await sleep(intervalMs)
  }
  say(`TIMEOUT waiting for ${label} after ${timeoutMs}ms`)
  return { hit: null, nodes: await dumpUI(), ms: Math.round(performance.now() - start) }
}

const waitAll = async (preds, timeoutMs = 35_000, label = "all", intervalMs = 800) => {
  const start = performance.now()
  while (performance.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    if (preds.every((p) => findNode(nodes, p))) return { ok: true, nodes, ms: Math.round(performance.now() - start) }
    await sleep(intervalMs)
  }
  say(`TIMEOUT waiting for ${label} after ${timeoutMs}ms`)
  return { ok: false, nodes: await dumpUI(), ms: Math.round(performance.now() - start) }
}

const typeText = async (s) => adb("shell", "input", "text", s.replaceAll(" ", "%s"))

const navUp = async (nodes) => {
  const up = findNode(nodes, (n) => hasExact(n, /^Navigate up$/i))
  if (up) {
    await tapNode(up, "Navigate up")
    await sleep(700)
    return await dumpUI()
  }
  await adb("shell", "input", "keyevent", "4")
  await sleep(700)
  return await dumpUI()
}

const tapTab = async (nodes, tabName) => {
  const re = new RegExp(`^${tabName}(,|$)`, "i")
  const tab =
    findNode(nodes, (n) => re.test(n.desc.trim()) && n.bounds[1] > 2050) ??
    findNode(nodes, (n) => hasExact(n, new RegExp(`^${tabName}$`, "i")) && n.bounds[1] > 2050)
  if (!tab) return nodes
  await tapNode(tab, `${tabName} tab`)
  await sleep(800)
  return await dumpUI()
}

const startRecord = async (remotePath, limitSec = 45) => {
  await adb("shell", "rm", "-f", remotePath)
  const proc = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", String(limitSec), remotePath], {
    stdio: "ignore",
  })
  await sleep(700)
  return proc
}

const stopRecord = async (proc, remotePath, localPath) => {
  await adb("shell", "sh", "-c", "pkill -INT screenrecord 2>/dev/null || kill -2 $(pidof screenrecord) 2>/dev/null || true")
  const deadline = performance.now() + 8000
  while (performance.now() < deadline) {
    const p = await adb("shell", "pidof", "screenrecord")
    if (!p.stdout.trim()) break
    await sleep(250)
  }
  await sleep(600)
  try { proc.kill() } catch {}
  await adb("pull", remotePath, localPath)
}


const fiveLongOpens = async (nodes) => {
  const lines = []
  for (let n = 1; n <= 5; n++) {
    let row = findNode(nodes, (node) => /\bDispatch\b/.test(txt(node)) && node.bounds[1] > 200 && node.bounds[1] < 2000)
    if (!row) {
      nodes = await dumpUI()
      row = findNode(nodes, (node) => /\bDispatch\b/.test(txt(node)) && node.bounds[1] > 200 && node.bounds[1] < 2000)
    }
    if (!row) throw new Error(`Dispatch row missing before open ${n}`)
    const remote = `/sdcard/open-${n}.mp4`
    const local = path.join(OUT, `open-${n}.mp4`)
    const rec = await startRecord(remote, 12)
    await tapNode(row, `long chat ${n}`)
    await sleep(6000)
    await stopRecord(rec, remote, local)
    const measured = await sh("python3", [path.join(process.cwd(), "walk53/touch-to-line.py"), local])
    const line = (measured.out || "").trim().split("\n").pop()
    lines.push(`${n} ${line || "failed"}`)
    say(`open ${n}: ${line || measured.out}`)
    if (n < 5) {
      nodes = await navUp(await dumpUI())
      await sleep(1000)
      nodes = await dumpUI()
    }
  }
  fs.writeFileSync(path.join(OUT, "five-opens.txt"), lines.join("\n") + "\n")
  return nodes
}

const parseAmStart = (out) => {
  const total = /TotalTime:\s*(\d+)/.exec(out)?.[1]
  const wait = /WaitTime:\s*(\d+)/.exec(out)?.[1]
  return { totalMs: total ? Number(total) : null, waitMs: wait ? Number(wait) : null }
}

const sampleVibestd = async (label) => {
  const r = await sh("sh", ["-c", "p=$(pgrep -n -x vibestd); ps -p $p -o pid,comm,etimes,rss,vsz,time; cat /proc/$p/stat"])
  fs.writeFileSync(path.join(OUT, `vibestd-${label}.txt`), `${new Date().toISOString()}\n${r.out}\n`)
}

const sampleAppMem = async (label) => {
  const r = await adb("shell", "dumpsys", "meminfo", APP)
  fs.writeFileSync(path.join(OUT, `mem-${label}.txt`), `${new Date().toISOString()}\n${r.stdout}\n`)
  const totalPss = /TOTAL PSS:\s*(\d+)/.exec(r.stdout)?.[1] ?? /TOTAL\s+(\d+)/.exec(r.stdout)?.[1]
  note(`app_pss_kb_${label}`, totalPss ? Number(totalPss) : null)
}

const seedHeavyState = async () => {
  const lead = fs.readFileSync("/tmp/shop-lead", "utf8").trim()
  const getResult = async (id) => {
    const r = await sh(VIBEST, ["result", id], { cwd: SHOP })
    if (!r.ok) return null
    try { return JSON.parse(r.stdout) } catch { return null }
  }
  await sampleVibestd("before-heavy")

  const init = await getResult(lead)
  let prevExec = init?.reply?.executionId ?? 1
  const tB0 = performance.now()
  let lastBatch = 0
  let batchErrors = 0
  say(`Seeding 530 batches on ${lead} (start exec ${prevExec})...`)
  for (let n = 1; n <= 530; n++) {
    const sent = await sh(VIBEST, ["send", lead, "--", `Batch ${n} packed`], { cwd: SHOP })
    if (!sent.ok) {
      batchErrors++
      say(`Batch ${n} send failed: ${sent.out.slice(0, 200)}`)
      if (batchErrors > 5) break
      await sleep(300)
      continue
    }
    const deadline = performance.now() + 25_000
    let done = false
    while (performance.now() < deadline) {
      const res = await getResult(lead)
      const ex = res?.reply?.executionId ?? 0
      if (ex > prevExec && res?.reply?.outcome === "completed") {
        prevExec = ex
        done = true
        break
      }
      await sleep(40)
    }
    if (!done) {
      batchErrors++
      say(`Batch ${n} timed out waiting for exec > ${prevExec}`)
      if (batchErrors > 3) break
    } else {
      lastBatch = n
      if (n % 100 === 0) say(`  seeded ${n}/530 batches (${((performance.now() - tB0) / 1000).toFixed(1)}s)`)
    }
  }
  const batchSec = Number(((performance.now() - tB0) / 1000).toFixed(1))
  say(`Seeded ${lastBatch} batches in ${batchSec}s (exec ${prevExec}, errors ${batchErrors})`)

  // Seed stopped manifests up to 100 sessions total (3 at a time)
  const lsRes = await sh(VIBEST, ["ls", "--stopped", "--limit", "100"], { cwd: SHOP })
  if (!lsRes.ok) throw new Error(`vibest ls failed: ${lsRes.out}`)
  const lsInit = JSON.parse(lsRes.stdout)
  const existing = (lsInit.data ?? []).length
  const targetExtra = Math.max(0, 100 - existing)
  let createdStopped = 0
  const tM0 = performance.now()
  say(`Seeding ${targetExtra} stopped manifests (existing ${existing})...`)
  for (let i = 1; i <= targetExtra; i += 3) {
    const chunk = [i, i + 1, i + 2].filter((k) => k <= targetExtra)
    await Promise.all(
      chunk.map(async (k) => {
        const l = await sh(
          VIBEST,
          ["api", "session.launch", "--harness", "pi", "--runtime", "hc", "--title", `Manifest ${k}`, "--prompt", `Manifest ${k}`],
          { cwd: SHOP },
        )
        if (!l.ok) return
        const m = /ses_[0-9A-Za-z]{26}/.exec(l.stdout)
        if (!m) return
        const sid = m[0]
        const wEnd = performance.now() + 15_000
        while (performance.now() < wEnd) {
          const res = await getResult(sid)
          if (res?.reply?.outcome === "completed") break
          await sleep(100)
        }
        const st = await sh(VIBEST, ["stop", sid], { cwd: SHOP })
        if (st.ok) createdStopped++
      }),
    )
  }
  const manifestSec = Number(((performance.now() - tM0) / 1000).toFixed(1))
  say(`Seeded ${createdStopped} stopped manifests in ${manifestSec}s`)

  // Left unread. The caller opens Agents home once first (#2170 should keep the lead), then marks them seen.
  const listed = await sh(VIBEST, ["ls", "--stopped", "--limit", "200"], { cwd: SHOP })
  const manifests = listed.ok ? (JSON.parse(listed.stdout).data ?? []).filter((row) => /^Manifest /.test(row.title ?? "")) : []

  // Real PTY timings for ls 100, ls 50, result, all message pages
  const ptyPy = `
import json, subprocess, time
lead = ${JSON.stringify(lead)}
vibest = ${JSON.stringify(VIBEST)}
def run_timed(cmd):
    t0 = time.monotonic_ns()
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True)
    return p.stdout, (time.monotonic_ns() - t0) / 1e6
out, ms100 = run_timed([vibest, "ls", "--stopped", "--limit", "100"])
d100 = json.loads(out)["data"]
st100 = {}
for s in d100: st100[s["state"]] = st100.get(s["state"], 0) + 1
out, ms50 = run_timed([vibest, "ls", "--stopped"])
d50 = json.loads(out)["data"]
out, msRes = run_timed([vibest, "result", lead])
rep = json.loads(out).get("reply")
cursor, page_ms, ids, roles = None, [], set(), {}
for _ in range(50):
    cmd = [vibest, "api", "experimental.session.message.list", "--session-id", lead]
    if cursor: cmd += ["--cursor", cursor]
    out, ms = run_timed(cmd)
    page_ms.append(round(ms, 1))
    obj = json.loads(out)
    for r in obj.get("data", []):
        ids.add(r.get("id"))
        roles[r.get("role")] = roles.get(r.get("role"), 0) + 1
    cursor = (obj.get("cursor") or {}).get("next")
    if not cursor: break
print(json.dumps({
    "ls100Ms": round(ms100, 1), "ls100Count": len(d100), "ls100Unique": len({s["sessionId"] for s in d100}), "ls100States": st100,
    "ls50Ms": round(ms50, 1), "ls50Count": len(d50),
    "resultMs": round(msRes, 1), "reply": rep,
    "pages": len(page_ms), "page1Ms": page_ms[0], "allPagesMs": round(sum(page_ms), 1),
    "uniqueRecords": len(ids), "roles": roles
}, indent=2))
`
  fs.writeFileSync("/tmp/phone-pty.py", ptyPy)
  const ptyRes = await sh("script", ["-qec", "python3 /tmp/phone-pty.py", path.join(OUT, "phone-pty.txt")], { cwd: SHOP })
  let ptyJson = {}
  try {
    const raw = fs.readFileSync(path.join(OUT, "phone-pty.txt"), "utf8")
    const m = /\{[\s\S]*\}/.exec(raw)
    if (m) ptyJson = JSON.parse(m[0])
  } catch {}
  await sampleVibestd("after-heavy")

  const heavySummary = { lead, lastBatch, batchSec, batchErrors, prevExec, createdStopped, manifestSec, manifests: manifests.length, pty: ptyJson }
  fs.writeFileSync(path.join(OUT, "heavy-seed.json"), JSON.stringify(heavySummary, null, 2) + "\n")
  return heavySummary
}

const markManifestsSeen = async () => {
  const listed = await sh(VIBEST, ["ls", "--stopped", "--limit", "200"], { cwd: SHOP })
  const manifests = listed.ok ? (JSON.parse(listed.stdout).data ?? []).filter((row) => /^Manifest /.test(row.title ?? "")) : []
  let markedSeen = 0
  for (let i = 0; i < manifests.length; i += 8) {
    const results = await Promise.all(
      manifests.slice(i, i + 8).map((row) => sh(VIBEST, ["api", "session.markSeen", "--session-id", row.sessionId], { cwd: SHOP })),
    )
    markedSeen += results.filter((each) => each.ok).length
  }
  say(`Marked ${markedSeen}/${manifests.length} manifests seen`)
  return markedSeen
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()
await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

try {
  // 0. Initial pair
  say("=== 0. Pairing Android main app over live iroh ===")
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, "Connect screen")
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  let nodes = await dumpUI()
  const tPair = await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  const pairWait = await waitAll(
    [(n) => /\bDispatch\b/.test(txt(n)), (n) => /\bCounter\b/.test(txt(n))],
    45_000,
    "Paired Agents home",
  )
  timings.initialPairMs = Math.round(performance.now() - tPair)
  await sleep(900)
  await snap("00-paired-initial")

  // 1. Undisturbed light paired cold launch #1 (ZERO uiautomator polling while recording!)
  say("=== 1. Light paired cold launch #1 (undisturbed video) ===")
  await adb("shell", "am", "force-stop", APP)
  await sleep(1500)
  const recLight = await startRecord("/sdcard/light-home.mp4", 30)
  const lightStart = await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  timings.lightColdAm = parseAmStart(lightStart.stdout)
  await sleep(9000)
  await stopRecord(recLight, "/sdcard/light-home.mp4", path.join(OUT, "light-home.mp4"))
  nodes = await snap("01-light-home")
  await sampleAppMem("light")

  // 1b. Steady-state light paired cold launch #2 (ZERO uiautomator polling while recording!)
  say("=== 1b. Steady-state light paired cold launch #2 (undisturbed video) ===")
  await adb("shell", "am", "force-stop", APP)
  await sleep(1500)
  const recLight2 = await startRecord("/sdcard/light-home-2.mp4", 30)
  const light2Start = await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  timings.light2ColdAm = parseAmStart(light2Start.stdout)
  await sleep(9000)
  await stopRecord(recLight2, "/sdcard/light-home-2.mp4", path.join(OUT, "light-home-2.mp4"))
  nodes = await snap("01b-light-home-2")

  // Open Dispatch chat on light state
  const dispLight = findNode(nodes, (n) => /\bDispatch\b/.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (dispLight) {
    const tdl = await tapNode(dispLight, "Dispatch (light)")
    const dlWait = await waitFor((n) => /Morning dispatch ready/i.test(txt(n)), 20_000, "Dispatch light chat")
    timings.lightOpenDispatchMs = Math.round(performance.now() - tdl)
    await snap("02-light-lead-chat")
    nodes = await navUp(await dumpUI())
  }

  // 2. Seed heavy state (530 batches = 1,064+ msgs, 100 total sessions)
  say("=== 2. Seeding 1,064+ messages & 100 sessions on vibestd ===")
  const heavy = await seedHeavyState()
  timings.heavySeed = {
    lastBatch: heavy.lastBatch,
    batchSec: heavy.batchSec,
    createdStopped: heavy.createdStopped,
    manifestSec: heavy.manifestSec,
    unreadManifests: heavy.manifests,
    pty: heavy.pty,
  }

  // 2b. Heavy cold launch while the stopped manifests are still unread (#2170 / F288).
  say("=== 2b. Heavy cold launch, manifests unread ===")
  await adb("shell", "am", "force-stop", APP)
  await sleep(1500)
  const recUnread = await startRecord("/sdcard/unread-home.mp4", 20)
  const unreadStart = await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  timings.unreadColdAm = parseAmStart(unreadStart.stdout)
  await sleep(9000)
  await stopRecord(recUnread, "/sdcard/unread-home.mp4", path.join(OUT, "unread-home.mp4"))
  nodes = await snap("03a-unread-home")
  const unreadLead = nodes.some((n) => /\bDispatch\b/.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  const unreadManifestsOnHome = nodes.filter((n) => /\bManifest \d+\b/.test(txt(n)) && n.bounds[1] > 200).length
  note("unread_home_shows_dispatch", unreadLead)
  note("unread_home_manifest_rows", unreadManifestsOnHome)
  timings.markedSeen = await markManifestsSeen()

  // 3. Heavy paired cold launch (100 sessions + 1,064 msgs, ZERO uiautomator polling while recording!)
  say("=== 3. Heavy paired cold launch (100 sessions + 1,064 msgs, undisturbed video) ===")
  await adb("shell", "am", "force-stop", APP)
  await sleep(1500)
  const recHeavy = await startRecord("/sdcard/heavy-home.mp4", 30)
  const heavyStart = await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  timings.heavyColdAm = parseAmStart(heavyStart.stdout)
  await sleep(9000)
  await stopRecord(recHeavy, "/sdcard/heavy-home.mp4", path.join(OUT, "heavy-home.mp4"))
  nodes = await snap("03-heavy-home")
  note("heavy_home_shows_manifest_rows", nodes.some((n) => /\bManifest \d+\b/.test(txt(n))))

  // 4. Open 1,064-message Dispatch chat from Agents (ZERO uiautomator polling while recording!)
  say("=== 4. Opening 1,064-message Dispatch chat (undisturbed video) ===")
  let dispHeavy = findNode(nodes, (n) => /\bDispatch\b/.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  let heavyOpenVia = "agents-home"
  if (!dispHeavy) {
    heavyOpenVia = "projects"
    say("Dispatch not on Agents home; opening it through Projects")
    nodes = await tapTab(await dumpUI(), "Projects")
    const shopRowEarly = findNode(nodes, (n) => /\bshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
    if (!shopRowEarly) throw new Error("shop row missing when opening the lead through Projects")
    await tapNode(shopRowEarly, "Projects -> shop (lead)")
    await waitFor((n) => /\bDispatch\b/.test(txt(n)), 20_000, "Dispatch in project")
    nodes = await dumpUI()
    dispHeavy = findNode(nodes, (n) => /\bDispatch\b/.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  }
  if (!dispHeavy) throw new Error("Dispatch row missing on heavy home and in the project")
  note("heavy_open_via", heavyOpenVia)
  if (heavyOpenVia !== "agents-home") throw new Error("five opens need Dispatch on Agents home")
  nodes = await fiveLongOpens(nodes)
  nodes = await snap("04-heavy-long-chat")
  note("long_chat_shows_batch_530", nodes.some((n) => /Batch 530 packed/i.test(txt(n))))

  // Scroll up twice in the 1,064-message conversation to check smoothness & pagination
  say("=== 5. Scrolling up and sending in 1,064-message chat ===")
  await adb("shell", "input", "swipe", "540", "700", "540", "1850", "250")
  await sleep(600)
  await adb("shell", "input", "swipe", "540", "700", "540", "1850", "250")
  await sleep(1000)
  nodes = await snap("05-long-chat-scrolled")

  // Type and send a follow-up in the 1,064-message chat
  const composer = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
  if (composer) {
    await tapNode(composer, "Long chat composer")
    await sleep(300)
    await typeText("Confirm final batch 531")
    await sleep(400)
    nodes = await dumpUI()
    const sendBtn = findNode(nodes, (n) => n.rid === "send-or-stop")
    if (sendBtn && sendBtn.enabled) {
      const tSend = await tapNode(sendBtn, "Send batch 531")
      await waitFor((n) => /Batch 531 confirmed/i.test(txt(n)), 30_000, "Batch 531 reply")
      timings.longChatSendToReplyMs = Math.round(performance.now() - tSend)
      await sleep(800)
      nodes = await snap("06-long-chat-sent")
    }
  }

  // 6. Switch between agents on phone (undisturbed videos): Dispatch -> Agents -> Counter -> Agents -> Dispatch
  say("=== 6. Switching agents on phone (undisturbed videos) ===")
  nodes = await navUp(await dumpUI())
  await sleep(500)
  nodes = await dumpUI()
  const cntRow = findNode(nodes, (n) => /\bCounter\b/.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (cntRow) {
    const recSw1 = await startRecord("/sdcard/switch-counter.mp4", 20)
    await tapNode(cntRow, "Switch -> Counter")
    await sleep(5000)
    await stopRecord(recSw1, "/sdcard/switch-counter.mp4", path.join(OUT, "switch-counter.mp4"))
    nodes = await snap("07-switch-counter")
    note("switch_counter_rendered", nodes.some((n) => /closing time|station sign|Waiting on your/i.test(txt(n))))
    nodes = await navUp(await dumpUI())
    await sleep(500)
    nodes = await dumpUI()
  }
  const dispRow2 = findNode(nodes, (n) => /\bDispatch\b/.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (dispRow2) {
    const recSw2 = await startRecord("/sdcard/switch-dispatch.mp4", 20)
    await tapNode(dispRow2, "Switch -> Dispatch (1,066 msgs)")
    await sleep(5000)
    await stopRecord(recSw2, "/sdcard/switch-dispatch.mp4", path.join(OUT, "switch-dispatch.mp4"))
    nodes = await snap("08-switch-dispatch-again")
    note("switch_dispatch_rendered", nodes.some((n) => /Batch 531 confirmed/i.test(txt(n))))
    nodes = await navUp(await dumpUI())
    await sleep(500)
  }

  // 7. Projects -> shop with 100 sessions (98 stopped manifests in Earlier)
  say("=== 7. Projects -> shop with 100 sessions ===")
  nodes = await tapTab(await dumpUI(), "Projects")
  nodes = await snap("09-projects-list")
  const shopRow = findNode(nodes, (n) => /\bshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (shopRow) {
    const tPrj = await tapNode(shopRow, "Projects -> shop")
    await waitFor((n) => /\bDispatch\b/.test(txt(n)), 20_000, "Project shop loaded")
    timings.openProjectShop100Ms = Math.round(performance.now() - tPrj)
    await sleep(700)
    nodes = await snap("10-project-shop-100")

    // Scroll down to inspect Earlier / stopped manifests
    await adb("shell", "input", "swipe", "540", "1750", "540", "650", "300")
    await sleep(700)
    nodes = await snap("11-project-shop-earlier")

    // Tap "Show N more" explicitly while filming undisturbed video for exact expand latency
    const showMoreBtn = findNode(nodes, (n) => /Show \d+ more|Show more/i.test(txt(n)))
    if (showMoreBtn) {
      note("project_shop_show_more_label", txt(showMoreBtn))
      const recEar = await startRecord("/sdcard/earlier-more.mp4", 20)
      await tapNode(showMoreBtn, `Tap ${txt(showMoreBtn)}`)
      await sleep(4500)
      await stopRecord(recEar, "/sdcard/earlier-more.mp4", path.join(OUT, "earlier-more.mp4"))
      nodes = await snap("12-project-shop-earlier-expanded")

      // Scroll down until the bottom of the Earlier list does not move, collecting all visible Manifest numbers
      const seenManifests = new Set()
      const collectManifests = (ns) => {
        for (const n of ns) {
          for (const m of txt(n).matchAll(/\bManifest (\d+)\b/g)) seenManifests.add(Number(m[1]))
        }
      }
      collectManifests(nodes)
      let prevSig = ""
      let sawMoreButtonAgain = false
      for (let s = 0; s < 30; s++) {
        await adb("shell", "input", "swipe", "540", "1850", "540", "450", "180")
        await sleep(300)
        nodes = await dumpUI()
        collectManifests(nodes)
        const moreAgain = findNode(nodes, (n) => /Show \d+ more|Show more|Load more/i.test(txt(n)))
        if (moreAgain) {
          sawMoreButtonAgain = true
          note("project_shop_second_more_button", txt(moreAgain))
          await tapNode(moreAgain, `Tap second more: ${txt(moreAgain)}`)
          await sleep(1000)
          continue
        }
        const sig = [...seenManifests].sort((a, b) => a - b).slice(0, 5).join(",") + "|" + nodes.map((n) => n.text).filter(Boolean).slice(-6).join("|")
        if (sig === prevSig) break
        prevSig = sig
      }
      nodes = await snap("13-project-shop-earlier-bottom")
      const sortedM = [...seenManifests].sort((a, b) => a - b)
      note("project_shop_earlier_seen_count", sortedM.length)
      note("project_shop_earlier_min_max", sortedM.length ? [sortedM[0], sortedM[sortedM.length - 1]] : [])
      note("project_shop_saw_more_button_again", sawMoreButtonAgain)
    }
  }

  await sampleAppMem("heavy")
  await sampleVibestd("final")
} finally {
  fs.writeFileSync(path.join(OUT, "phone-timings.json"), JSON.stringify(timings, null, 2) + "\n")
  fs.writeFileSync(path.join(OUT, "phone-notes.json"), JSON.stringify(notes, null, 2) + "\n")
  fs.writeFileSync(
    path.join(OUT, "phone-ui-texts.txt"),
    uiLog
      .map((s) => `=== ${s.name} ===\n` + s.items.map((i) => `${i.rid ? `[${i.rid}] ` : ""}${i.text || ""}${i.desc ? ` (desc: ${i.desc})` : ""}${i.enabled === false ? " [disabled]" : ""}`).join("\n"))
      .join("\n\n") + "\n",
  )
  say("Android Round 61 speed walk finished.", JSON.stringify(timings))
}
