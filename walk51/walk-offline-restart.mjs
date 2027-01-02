// Round 51 Pass 3: Verify Attention tab offline, Projects tab offline, Chat Model sheet offline,
// rides Changes diff, and vibest server restart --yes while Chat is open (F218 + F185).
import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const APK = process.env.APK
const PICS = path.join(OUT, "pics")
const APP = "dev.vibest.mobile"
const sleep = timers.setTimeout
fs.mkdirSync(PICS, { recursive: true })

const sh = (command, args, options = {}) =>
  new Promise((resolve) => {
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", timeout: 90_000, maxBuffer: 32 << 20, ...options },
      (error, stdout, stderr) =>
        resolve({ ok: error === null, code: error?.code ?? 0, stdout, stderr, out: `${stdout}${stderr}`.trim() }),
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
  await sleep(450)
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
  await adb("shell", "input", "tap", String(x), String(y))
}

const back = async () => {
  await adb("shell", "input", "keyevent", "4")
  await sleep(600)
}

const waitFor = async (pred, timeoutMs = 30_000, label = "condition") => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    const hit = findNode(nodes, pred)
    if (hit) return { hit, nodes, ms: Date.now() - start }
    await sleep(300)
  }
  say(`TIMEOUT waiting for ${label} after ${timeoutMs}ms`)
  return { hit: null, nodes: await dumpUI(), ms: Date.now() - start }
}

const waitUntilGone = async (pred, timeoutMs = 30_000, label = "gone") => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    if (!findNode(nodes, pred)) return { ok: true, nodes, ms: Date.now() - start }
    await sleep(300)
  }
  return { ok: false, nodes: await dumpUI(), ms: Date.now() - start }
}

const setNetwork = async (on) => {
  const mode = on ? "enable" : "disable"
  await adb("shell", "svc", "wifi", mode)
  await adb("shell", "svc", "data", mode)
}

const waitAndroidNetUp = async (timeoutMs = 30_000) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const r = await adb("shell", "dumpsys", "connectivity")
    if (!/Active default network: none/.test(r.out)) return Date.now() - start
    await sleep(200)
  }
  return null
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

const stopRecord = async (proc, remotePath, localPath) => {
  if (!proc) return
  try {
    proc.kill("SIGINT")
  } catch {}
  for (let i = 0; i < 30; i++) {
    const p = await adb("shell", "pidof", "screenrecord")
    if (!p.stdout.trim()) break
    await sleep(250)
  }
  await adb("pull", remotePath, localPath)
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()
await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)
await adb("logcat", "-c")

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/p3.mp4"], { stdio: "ignore" })

try {
  // 1. Pair cleanly
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, "Connect screen")
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  const cf = await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  await tapNode(cf.hit, "Connect confirm")
  await waitFor((n) => /brake clinic|inner tubes|Weekend Bench/i.test(txt(n)), 45_000, "Paired Agents home")
  await sleep(900)
  let nodes = await snap("01-home-online")

  // 2. Drop network right on Agents Home and inspect ALL 3 tabs + Chat model sheet offline!
  const tDrop = Date.now()
  await setNetwork(false)
  await waitFor((n) => /no internet|offline|cannot be reached|last seen/i.test(txt(n)), 20_000, "Offline on Home")
  timings.offline_detect_home_ms = Date.now() - tDrop
  await sleep(500)
  nodes = await snap("02-home-offline")

  // Attention tab offline!
  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("03-attention-offline")
  note("attention_offline_shows_nothing_needs_you", nodes.some((n) => /Nothing needs you/i.test(txt(n))))
  note("attention_offline_shows_cached_asks", nodes.some((n) => /brake clinic cutoff|inner tubes/i.test(txt(n))))

  // Projects tab offline!
  nodes = await tapTab(nodes, "Projects")
  nodes = await snap("04-projects-offline")
  note("projects_offline_texts", nodes.filter((n) => n.pkg === APP && n.bounds && n.bounds[1] > 200 && n.bounds[1] < 1600 && n.text).map((n) => n.text))

  // Open Weekend Bench Chat offline and tap Model pill (`Local · medium`) to see what happens offline!
  nodes = await tapTab(nodes, "Agents")
  const leadOff = findNode(nodes, (n) => /Weekend Bench/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (leadOff) {
    await tapNode(leadOff, "Weekend Bench offline")
    await sleep(800)
    nodes = await dumpUI()
    const settingsPill = findNode(nodes, (n) => n.rid === "settings" || /\bLocal\b/i.test(txt(n)) && n.bounds[1] > 1800)
    if (settingsPill) {
      await tapNode(settingsPill, "Model pill offline")
      await sleep(700)
      nodes = await snap("05-chat-model-sheet-offline")
      const fastOff = findNode(nodes, (n) => /Local Fast/i.test(txt(n)))
      note("offline_model_fast_enabled", fastOff?.enabled ?? null)
      if (fastOff) {
        await tapNode(fastOff, "Tap Local Fast while offline")
        await sleep(1000)
        nodes = await snap("05b-chat-model-tapped-offline")
      }
      await back()
      await sleep(500)
    }
  }

  // 3. Restore network -> verify reconnect -> test vibest server restart --yes with stopped Parts having open Attention question!
  const tRe = Date.now()
  await setNetwork(true)
  timings.android_net_up_ms = await waitAndroidNetUp(25_000)
  await waitUntilGone((n) => /no internet|offline|cannot be reached|connecting|last seen/i.test(txt(n)), 25_000, "Reconnected")
  timings.reconnect_ms = Date.now() - tRe
  await sleep(1000)

  const sessions = JSON.parse(fs.readFileSync(path.join(OUT, "sessions.json"), "utf8"))
  await sh("vibest", ["stop", sessions.Parts], { cwd: path.join(process.env.HOME, "workshop") })
  await sleep(800)

  nodes = await snap("06-before-server-restart-chat")
  const tSrv = Date.now()
  const restartP = sh("vibest", ["server", "restart", "--yes"], { cwd: path.join(process.env.HOME, "workshop") })
  await sleep(700)
  await snap("06b-during-server-restart-chat")
  const rRes = await restartP
  note("server_restart_exit", rRes.code)
  await waitUntilGone((n) => /connecting|reconnecting|offline|cannot be reached/i.test(txt(n)), 30_000, "Reconnected after server restart")
  timings.server_restart_reconnect_ms = Date.now() - tSrv
  await sleep(1200)
  nodes = await snap("06c-after-server-restart-chat")
  note("chat_kept_model_after_restart", nodes.some((n) => /Local/i.test(txt(n))))

  await back()
  await sleep(900)
  nodes = await snap("07-home-after-server-restart")
  note("stopped_parts_name_kept_after_restart", nodes.some((n) => /\bParts\b/.test(txt(n))))

  // Check Settings -> computer detail after server restart
  const gear = findNode(nodes, (n) => /Settings/i.test(txt(n)) && n.bounds[1] < 280)
  if (gear) {
    await tapNode(gear, "Settings gear")
    await sleep(700)
    nodes = await snap("08-settings")
    const compRow = findNode(nodes, (n) => /Connected|runner/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 1200)
    if (compRow) {
      await tapNode(compRow, "Computer detail")
      await sleep(800)
      await snap("08b-computer-detail-after-restart")
    }
  }
} finally {
  await setNetwork(true)
  await stopRecord(rec, "/sdcard/p3.mp4", path.join(OUT, "phone-p3.mp4"))
  const lc = await adb("logcat", "-d", "-s", "ReactNativeJS:E", "AndroidRuntime:E", "VibestIroh:E")
  fs.writeFileSync(path.join(OUT, "logcat-errors.txt"), lc.stdout)
  fs.writeFileSync(path.join(OUT, "ui-log.json"), JSON.stringify(uiLog, null, 2))
  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2))
  fs.writeFileSync(path.join(OUT, "notes.json"), JSON.stringify(notes, null, 2))
}
