// Round 51 Job 2 (walk-media): wide photo pre-send lightbox, instant offline detection + disabled FABs offline (F216),
// offline reopen + >65s offline banner aging, am force-stop with draft text + attached wide photo (F215),
// reconnect & send -> folded running turn (#2121) -> sent wide bubble + lightbox + Changes (clinic.md + rack-map.png image diff F233),
// New agent in remote-less rides with portrait route-card-tall.png (F215 uncropped + F209 no publish),
// and vibest server restart --yes while Chat open (F218 model bar, stopped agent names, Settings -> computer).
import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const APK = process.env.APK
const PICS = path.join(OUT, "pics")
const PHOTOS = path.join(OUT, "photos")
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

const textsOf = (nodes, allPkgs = false) =>
  nodes
    .filter((n) => (allPkgs || n.pkg === APP) && (n.text || n.desc || n.rid))
    .map((n) => ({
      pkg: n.pkg,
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

const snap = async (name, allPkgs = false) => {
  await sleep(450)
  const file = path.join(PICS, `${name}.png`)
  await sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`])
  const nodes = await dumpUI()
  uiLog.push({ name, items: textsOf(nodes, allPkgs) })
  say(`snap ${name} (${nodes.filter((n) => allPkgs || n.pkg === APP).length} nodes)`)
  return nodes
}

const findNode = (nodes, pred) => nodes.find((n) => n.pkg === APP && n.bounds && pred(n))
const findAny = (nodes, pred) => nodes.find((n) => n.bounds && pred(n))
const center = (b) => [Math.round((b[0] + b[2]) / 2), Math.round((b[1] + b[3]) / 2)]

const tapNode = async (node, label = "") => {
  if (!node?.bounds) throw new Error(`Missing node for tap: ${label}`)
  const [x, y] = center(node.bounds)
  say(`tap ${label || node.text || node.desc || node.rid} at ${x},${y}`)
  await adb("shell", "input", "tap", String(x), String(y))
}

const typeText = async (s) => {
  const esc = s.replace(/ /g, "%s").replace(/['"\\();&|<>`$]/g, "")
  await adb("shell", "input", "text", esc)
}

const back = async () => {
  await adb("shell", "input", "keyevent", "4")
  await sleep(600)
}

const waitFor = async (pred, timeoutMs = 30_000, label = "condition", allPkgs = false) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    const hit = allPkgs ? findAny(nodes, pred) : findNode(nodes, pred)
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

const attachFileByName = async (filename, snapPrefix) => {
  let nodes = await dumpUI()
  const addBtn = findNode(nodes, (n) => n.rid === "add-files") ?? findNode(nodes, (n) => /add photos|attach/i.test(txt(n)))
  if (!addBtn) {
    say(`WARNING: no add-files button for ${filename}`)
    return nodes
  }
  await tapNode(addBtn, `Attach (+) for ${filename}`)
  await sleep(700)
  nodes = await dumpUI()
  const filesBtn = findNode(nodes, (n) => /choose files/i.test(txt(n)))
  if (filesBtn) {
    await tapNode(filesBtn, "Choose files")
    // Wait for picker content (Images chip or file list) to finish loading
    await waitFor((n) => n.text.includes(filename) || /^Recent files$/i.test(n.text.trim()) || /^Images$/i.test(n.text.trim()), 15_000, "Android file picker", true)
    await sleep(1200)
    nodes = await snap(`${snapPrefix}-picker`, true)
    let fileNode = findAny(nodes, (n) => n.text.includes(filename) || n.desc.includes(filename))
    if (!fileNode) {
      const imgsChip = findAny(nodes, (n) => /^Images$/i.test(n.text.trim()))
      if (imgsChip) {
        await tapNode(imgsChip, "Images chip")
        const wImg = await waitFor((n) => n.text.includes(filename) || n.desc.includes(filename), 10_000, `${filename} in Images`, true)
        nodes = wImg.nodes
        fileNode = wImg.hit
      }
    }
    if (!fileNode) {
      await adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
      await sleep(700)
      nodes = await dumpUI()
      fileNode = findAny(nodes, (n) => n.text.includes(filename) || n.desc.includes(filename))
    }
    if (fileNode) {
      await tapNode(fileNode, `Select ${filename}`)
      await sleep(1500)
    } else {
      say(`WARNING: ${filename} not found in picker`)
      await back()
    }
  }
  return await dumpUI()
}

const pushPhoto = async (fname) => {
  await adb("push", path.join(PHOTOS, fname), `/sdcard/Pictures/${fname}`)
  await adb("push", path.join(PHOTOS, fname), `/sdcard/Download/${fname}`)
  await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", `file:///sdcard/Pictures/${fname}`)
  await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", `file:///sdcard/Download/${fname}`)
  await sleep(1800)
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()
// Push ONLY bench-board-wide.png first so it is at the top of Recent & Images!
await pushPhoto("bench-board-wide.png")

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)
await adb("logcat", "-c")

let rec1 = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/media-1.mp4"], { stdio: "ignore" })
let rec2 = null

try {
  // 1. Pair cleanly
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, "Connect screen")
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  const cf = await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  await tapNode(cf.hit, "Connect confirm")
  await waitFor((n) => /brake clinic|inner tubes|Weekend Bench/i.test(txt(n)), 45_000, "Paired Agents home")
  await sleep(900)
  let nodes = await snap("01-home")

  // 2. Open Weekend Bench -> attach wide bench-board-wide.png -> preview lightbox -> type caption
  const leadHome = findNode(nodes, (n) => /Weekend Bench/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 2000)
  await tapNode(leadHome, "Weekend Bench")
  await waitFor((n) => n.rid === "message" || /bench board/i.test(txt(n)), 20_000, "Lead chat")
  await sleep(800)

  nodes = await attachFileByName("bench-board-wide.png", "02-wide")
  nodes = await snap("02b-wide-attached")

  const thumb = findNode(nodes, (n) => /bench-board-wide\.png/i.test(txt(n)))
  note("wide_attached_in_composer", Boolean(thumb))
  if (thumb) {
    await tapNode(thumb, "Pre-send wide thumbnail")
    await sleep(700)
    nodes = await snap("02c-wide-presend-lightbox")
    const closeLb = findNode(nodes, (n) => /^Close$/i.test(txt(n)))
    if (closeLb) {
      await tapNode(closeLb, "Close lightbox")
      await sleep(600)
    } else {
      await back()
    }
    nodes = await dumpUI()
  }

  const msgField = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
  await tapNode(msgField, "Caption field")
  await sleep(300)
  await typeText("Update clinic.md from this bench board photo and save rack-map.png")
  await sleep(400)
  await back()
  nodes = await snap("03-draft-text-and-photo-ready")

  // 3. Drop network (F216 instant detection + offline nav + FAB disabled + >65s aging!)
  const tDrop = Date.now()
  await setNetwork(false)
  const offChat = await waitFor(
    (n) => /no internet|offline|cannot be reached|connecting|last seen/i.test(txt(n)),
    25_000,
    "Offline banner in Chat",
  )
  timings.offline_detect_chat_ms = Date.now() - tDrop
  note("offline_chat_banner_text", offChat.hit ? txt(offChat.hit) : null)
  nodes = await snap("04-chat-offline-immediate")
  const sendOff = findNode(nodes, (n) => n.rid === "send" || /^Send$/i.test(txt(n)))
  note("chat_send_enabled_offline", sendOff?.enabled ?? null)

  // Navigate Back to Agents Home offline -> verify + New agent FAB disabled (F216!)
  await back()
  await sleep(700)
  nodes = await snap("04b-home-offline-fab")
  const fabHome = findNode(nodes, (n) => /New agent/i.test(txt(n)))
  note("home_fab_enabled_offline", fabHome?.enabled ?? null)

  // Check Projects -> workshop offline too
  nodes = await tapTab(nodes, "Projects")
  const wsOff = findNode(nodes, (n) => /\bworkshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (wsOff) {
    await tapNode(wsOff, "workshop offline")
    await sleep(700)
    nodes = await snap("04c-project-offline-fab")
    const fabProj = findNode(nodes, (n) => /New agent/i.test(txt(n)))
    note("project_fab_enabled_offline", fabProj?.enabled ?? null)
  }

  // Reopen Weekend Bench offline -> verify history + draft text + attached wide photo survive!
  const leadOff = findNode(nodes, (n) => /Weekend Bench/i.test(txt(n)))
  if (leadOff) {
    await tapNode(leadOff, "Reopen Weekend Bench offline")
    await sleep(800)
    nodes = await snap("04d-chat-reopened-offline")
    note("offline_reopen_kept_text", nodes.some((n) => /bench board photo/i.test(txt(n))))
    note("offline_reopen_kept_photo", nodes.some((n) => /bench-board-wide\.png/i.test(txt(n))))
  }

  // Wait until >66s offline to verify banner ages from "just now" -> "1m ago"
  const elapsedOff = Date.now() - tDrop
  if (elapsedOff < 66_000) await sleep(66_000 - elapsedOff)
  nodes = await snap("04e-chat-offline-66s-aged")

  // Reconnect & measure speed
  const tRe = Date.now()
  await setNetwork(true)
  timings.android_net_up_chat_ms = await waitAndroidNetUp(25_000)
  await waitUntilGone(
    (n) => /no internet|offline|cannot be reached|connecting|last seen/i.test(txt(n)),
    25_000,
    "Offline banner cleared in Chat",
  )
  timings.reconnect_chat_ms = Date.now() - tRe
  await sleep(600)
  nodes = await snap("05-chat-reconnected")

  // 4. TEST F215 DRAFT PHOTO SURVIVAL ACROSS am force-stop + cold relaunch!
  await adb("shell", "am", "force-stop", APP)
  await sleep(1200)
  const tRelaunch = Date.now()
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /Weekend Bench|Draft:/i.test(txt(n)), 45_000, "Paired relaunch Home")
  timings.paired_relaunch_ms = Date.now() - tRelaunch
  await sleep(800)
  nodes = await snap("06-after-force-stop-home")
  note("home_shows_draft_after_kill", nodes.some((n) => /Draft:/i.test(txt(n))))

  const leadAfterKill = findNode(nodes, (n) => /Weekend Bench/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 2000)
  await tapNode(leadAfterKill, "Open Weekend Bench after force-stop")
  await sleep(1000)
  nodes = await snap("06b-after-force-stop-chat")
  const keptTextKill = nodes.some((n) => /bench board photo/i.test(txt(n)))
  const keptPhotoKill = nodes.some((n) => /bench-board-wide\.png/i.test(txt(n)))
  note("force_stop_kept_draft_text", keptTextKill)
  note("force_stop_kept_draft_photo", keptPhotoKill)

  if (!keptPhotoKill) {
    nodes = await attachFileByName("bench-board-wide.png", "06c-reattach")
  }
  if (!keptTextKill) {
    const mf = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (mf) {
      await tapNode(mf, "Re-type caption")
      await sleep(300)
      await typeText("Update clinic.md from this bench board photo and save rack-map.png")
      await back()
    }
  }

  // Switch recording segment
  await stopRecord(rec1, "/sdcard/media-1.mp4", path.join(OUT, "phone-media-1.mp4"))
  rec1 = null
  rec2 = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/media-2.mp4"], { stdio: "ignore" })

  // 5. Send wide photo + caption -> capture #2121 folded running turn during 6s sleep -> inspect sent photo, lightbox, & Changes (text + PNG diff F233)!
  nodes = await dumpUI()
  const sendBtn = findNode(nodes, (n) => n.rid === "send" || /^Send$/i.test(txt(n)))
  if (sendBtn) {
    const tSendPhoto = Date.now()
    await tapNode(sendBtn, "Send wide photo + caption")
    // Capture folded running turn mid-flight (#2121)
    await sleep(3000)
    await snap("07-wide-photo-working-folded")
    await waitFor((n) => /saw the photo and updated clinic\.md/i.test(txt(n)), 35_000, "Pi replied to wide photo")
    timings.send_wide_photo_ms = Date.now() - tSendPhoto
    await sleep(800)
    nodes = await snap("07b-wide-photo-sent-replied")

    // Tap sent wide photo for post-send lightbox
    const sentImg = findNode(nodes, (n) => /bench-board-wide\.png|Image/i.test(txt(n)) && n.bounds[1] > 250 && n.bounds[1] < 1800)
    if (sentImg) {
      await tapNode(sentImg, "Post-send wide photo lightbox")
      await sleep(700)
      await snap("07c-wide-sent-lightbox")
      await back()
      nodes = await dumpUI()
    }

    // Open Changes from Chat (check clinic.md + rack-map.png image diff F233 / #2091!)
    const chgLink = findNode(nodes, (n) => /\b2 files\b|\bfile\b|Changes/i.test(txt(n)) && n.bounds[1] > 200)
    if (chgLink) {
      const tChg = Date.now()
      await tapNode(chgLink, "Open workshop Changes")
      await waitFor((n) => /clinic\.md|rack-map\.png/i.test(txt(n)), 20_000, "Changes loaded")
      timings.open_changes_ms = Date.now() - tChg
      await sleep(800)
      nodes = await snap("08-workshop-changes")
      // Scroll down to inspect rack-map.png if below fold
      await adb("shell", "input", "swipe", "540", "1700", "540", "700", "350")
      await sleep(700)
      await snap("08b-workshop-changes-scrolled")
      await back()
      nodes = await dumpUI()
    }
  }

  // 6. Start a new agent in remote-less project `rides` with PORTRAIT route-card-tall.png (verify F215 uncropped portrait & F209 no publish!)
  await pushPhoto("route-card-tall.png")
  for (let i = 0; i < 6; i++) {
    nodes = await dumpUI()
    if (findNode(nodes, (n) => /^Agents(,|$)/i.test(n.desc.trim()) && n.bounds[1] > 2050)) break
    await back()
  }
  nodes = await tapTab(await dumpUI(), "Agents")
  const fab = findNode(nodes, (n) => /New agent/i.test(txt(n)))
  if (fab) {
    await tapNode(fab, "+ New agent")
    await sleep(900)
    nodes = await dumpUI()

    // Switch project from workshop -> rides
    const projBtn = findNode(nodes, (n) => /\bworkshop\b/i.test(txt(n)) && n.bounds[1] > 200)
    if (projBtn) {
      await tapNode(projBtn, "Project picker")
      await sleep(700)
      nodes = await dumpUI()
      const ridesOpt = findNode(nodes, (n) => /\brides\b/i.test(txt(n)))
      if (ridesOpt) {
        await tapNode(ridesOpt, "Select rides")
        await sleep(600)
      }
    }

    nodes = await attachFileByName("route-card-tall.png", "09-portrait")
    const taskField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
    if (taskField) {
      await tapNode(taskField, "Task field")
      await sleep(300)
      await typeText("Write route.md from this portrait route card")
      await sleep(400)
      await back()
    }
    nodes = await snap("09b-new-agent-rides-portrait-ready")
    const startBtn = findNode(nodes, (n) => n.rid === "start-agent" || /^Start$/i.test(txt(n)) || /^Send$/i.test(txt(n)))
    if (startBtn) {
      const tRides = Date.now()
      await tapNode(startBtn, "Launch rides agent with portrait photo")
      await waitFor((n) => /saw the photo and updated route\.md/i.test(txt(n)), 35_000, "rides agent replied")
      timings.rides_portrait_launch_ms = Date.now() - tRides
      await sleep(900)
      nodes = await snap("10-rides-portrait-chat")
      note("rides_hides_publish_btn", !nodes.some((n) => /Commit, push and open a pull request/i.test(txt(n))))

      const ridesChg = findNode(nodes, (n) => /\b1 file\b|route\.md/i.test(txt(n)) && n.bounds[1] > 400)
      if (ridesChg) {
        await tapNode(ridesChg, "rides Changes")
        await sleep(900)
        await snap("10b-rides-changes")
        await back()
      }
      await back()
    }
  }

  // 7. Stop Parts (still has open Attention question!) and run `vibest server restart --yes` while Weekend Bench Chat is open (F218 + F185 test!)
  const sessions = JSON.parse(fs.readFileSync(path.join(OUT, "sessions.json"), "utf8"))
  await sh("vibest", ["stop", sessions.Parts], { cwd: path.join(process.env.HOME, "workshop") })
  await sleep(600)

  nodes = await tapTab(await dumpUI(), "Agents")
  const leadBeforeR = findNode(nodes, (n) => /Weekend Bench/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 2000)
  if (leadBeforeR) {
    await tapNode(leadBeforeR, "Open Weekend Bench before server restart")
    await sleep(800)
    await snap("11-before-server-restart-chat")

    const tSrv = Date.now()
    const restartP = sh("vibest", ["server", "restart", "--yes"], { cwd: path.join(process.env.HOME, "workshop") })
    await sleep(700)
    await snap("11b-during-server-restart-chat")
    const rRes = await restartP
    note("server_restart_exit", rRes.code)
    await waitUntilGone((n) => /connecting|reconnecting|offline|cannot be reached/i.test(txt(n)), 30_000, "Reconnected after server restart")
    timings.server_restart_reconnect_ms = Date.now() - tSrv
    await sleep(1000)
    nodes = await snap("11c-after-server-restart-chat")
    await back()
    await sleep(800)
    nodes = await snap("12-home-after-server-restart")
    note("stopped_parts_name_kept_after_restart", nodes.some((n) => /\bParts\b/.test(txt(n))))

    // Check Settings -> computer detail (F218!)
    const gear = findNode(nodes, (n) => /Settings/i.test(txt(n)) && n.bounds[1] < 280)
    if (gear) {
      await tapNode(gear, "Settings gear")
      await sleep(700)
      nodes = await snap("13-settings")
      const compRow = findNode(nodes, (n) => /Connected|runner/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 1200)
      if (compRow) {
        await tapNode(compRow, "Computer detail")
        await sleep(800)
        await snap("13b-computer-detail-after-restart")
      }
    }
  }
} finally {
  await setNetwork(true)
  await stopRecord(rec1, "/sdcard/media-1.mp4", path.join(OUT, "phone-media-1.mp4"))
  await stopRecord(rec2, "/sdcard/media-2.mp4", path.join(OUT, "phone-media-2.mp4"))
  const lc = await adb("logcat", "-d", "-s", "ReactNativeJS:E", "AndroidRuntime:E", "VibestIroh:E")
  fs.writeFileSync(path.join(OUT, "logcat-errors.txt"), lc.stdout)
  fs.writeFileSync(path.join(OUT, "ui-log.json"), JSON.stringify(uiLog, null, 2))
  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2))
  fs.writeFileSync(path.join(OUT, "notes.json"), JSON.stringify(notes, null, 2))
}
