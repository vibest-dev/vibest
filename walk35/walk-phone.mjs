// Round 35 Pass 2: complete away-from-the-desk Android walk on origin/main APK (79348fa) over live iroh.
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
  s
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")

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

const redact = (s) =>
  String(s)
    .replace(/link=[^\s"']+/g, "link=<REDACTED>")
    .replace(/vbi1_\S+/g, "vbi1_<REDACTED>")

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
  const visible = textsOf(nodes, allPkgs)
  uiLog.push({ name, items: visible })
  say(`snap ${name} (${visible.length} nodes)`)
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
  say(`TIMEOUT waiting gone for ${label} after ${timeoutMs}ms`)
  return { ok: false, nodes: await dumpUI(), ms: Date.now() - start }
}

const typeText = async (s) => {
  const encoded = s.replaceAll(" ", "%s")
  await adb("shell", "input", "text", encoded)
}

const back = async () => {
  say("key BACK")
  await adb("shell", "input", "keyevent", "4")
  await sleep(750)
}

const navUp = async (nodes) => {
  const up = findNode(nodes, (n) => hasExact(n, /^Navigate up$/i))
  if (up) {
    await tapNode(up, "Navigate up")
    await sleep(750)
    return await dumpUI()
  }
  await back()
  return await dumpUI()
}

const swipeUp = async () => {
  await adb("shell", "input", "swipe", "540", "1750", "540", "600", "300")
  await sleep(600)
}

const setNetwork = async (on) => {
  const mode = on ? "enable" : "disable"
  await adb("shell", "svc", "wifi", mode)
  await adb("shell", "svc", "data", mode)
}

const waitAndroidNetUp = async (timeoutMs = 45_000) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const r = await adb("shell", "dumpsys", "connectivity")
    if (!/Active default network: none/.test(r.out)) return Date.now() - start
    await sleep(250)
  }
  return null
}

const peerConnected = async () => {
  const r = await sh("vibest", ["environment", "ls"])
  if (!r.ok) return false
  try {
    const parsed = JSON.parse(r.stdout)
    const guests = parsed.guests ?? parsed.data?.guests ?? []
    return guests.some((g) => g.connected === true)
  } catch {
    return /connected/i.test(r.stdout)
  }
}

const waitPeer = async (wanted, timeoutMs = 45_000) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if ((await peerConnected()) === wanted) return Date.now() - start
    await sleep(250)
  }
  return null
}

const tapTab = async (nodes, tabName) => {
  const re = new RegExp(`^${tabName}(,|$)`, "i")
  const tab =
    findNode(nodes, (n) => re.test(n.desc.trim()) && n.bounds[1] > 2050) ??
    findNode(nodes, (n) => hasExact(n, new RegExp(`^${tabName}$`, "i")) && n.bounds[1] > 2050)
  if (!tab) {
    say(`WARNING: tab ${tabName} not found`)
    return nodes
  }
  await tapNode(tab, `${tabName} tab`)
  await sleep(850)
  return await dumpUI()
}

const attachPhoto = async (nodes, fileName, snapPrefix) => {
  const addBtn =
    findNode(nodes, (n) => n.rid === "add-files") ??
    findNode(nodes, (n) => /add photos|attach/i.test(txt(n)))
  if (!addBtn) {
    say(`WARNING: add-files button not found for ${fileName}`)
    return await dumpUI()
  }
  await tapNode(addBtn, "Attach (+)")
  await sleep(600)
  nodes = await snap(`${snapPrefix}-menu`, true)

  const filesBtn = findNode(nodes, (n) => /choose files/i.test(txt(n)))
  if (filesBtn) {
    await tapNode(filesBtn, "Choose files")
    await sleep(1800)
    nodes = await snap(`${snapPrefix}-files-picker`, true)
    let fileNode = findAny(nodes, (n) => n.text.includes(fileName) || n.desc.includes(fileName))
    if (!fileNode) {
      const roots = findAny(nodes, (n) => /show roots/i.test(txt(n)))
      if (roots) {
        await tapNode(roots, "Show roots")
        await sleep(700)
        nodes = await dumpUI()
        const dl = findAny(nodes, (n) => /^Downloads$/i.test(n.text.trim()))
        if (dl) {
          await tapNode(dl, "Downloads")
          await sleep(1000)
          nodes = await dumpUI()
          fileNode = findAny(nodes, (n) => n.text.includes(fileName) || n.desc.includes(fileName))
        }
      }
    }
    if (fileNode) {
      await tapNode(fileNode, `Select ${fileName}`)
      await sleep(1200)
    } else {
      say(`WARNING: could not locate ${fileName} in picker`)
      await back()
    }
  }
  return await dumpUI()
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()
say(`Loaded decoded QR link (${phoneLink.length} chars)`)

for (const fname of ["chalkboard-wide.png", "allergen-card.png"]) {
  const src = path.join(PHOTOS, fname)
  await adb("push", src, `/sdcard/Pictures/${fname}`)
  await adb("push", src, `/sdcard/Download/${fname}`)
  await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", `file:///sdcard/Pictures/${fname}`)
  await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", `file:///sdcard/Download/${fname}`)
}
await sleep(2000)

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

const startRec = (file) =>
  childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", file], {
    stdio: "ignore",
  })

let rec1 = startRec("/sdcard/phone-part1.mp4")
let rec2 = null
let rec3 = null

const leadPattern = /Vibest\/bakery|Lead Saturday bakery prep|Weekend Menu/i

try {
  // === 1. Cold launch & pair via decoded QR link ===
  const tLaunch = Date.now()
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, "Connect screen")
  timings.cold_launch_ms = Date.now() - tLaunch
  let nodes = await snap("01-connect")

  const tLink = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go" || /connect to this/i.test(txt(n)), 25_000, "Connect confirm")
  timings.link_to_confirm_ms = Date.now() - tLink
  nodes = await snap("02-connect-confirm")

  const goBtn = findNode(nodes, (n) => n.rid === "connect-go") ?? findNode(nodes, (n) => hasExact(n, /^Connect$/i))
  const tPair = Date.now()
  await tapNode(goBtn, "Connect confirm")
  await sleep(350)
  await snap("02b-right-after-connect")
  await waitFor((n) => /pickup cutoff|oat milk|Vibest\/bakery/i.test(txt(n)), 45_000, "Agents home")
  timings.pair_to_home_ms = Date.now() - tPair
  await sleep(900)
  nodes = await snap("03-home-with-questions")

  const envPaired = await sh("vibest", ["environment", "ls"])
  fs.writeFileSync(path.join(OUT, "env-ls-paired.txt"), `exit=${envPaired.code}\n${envPaired.out}\n`)

  // === 2. Projects tab -> bakery (verify #2050 F200: project questions + Done label + Earlier Friday Prep) ===
  nodes = await tapTab(nodes, "Projects")
  nodes = await snap("04-projects-list")

  const bakeryRow = findNode(nodes, (n) => /\bbakery\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (bakeryRow) {
    await tapNode(bakeryRow, "bakery project")
    await sleep(900)
    nodes = await snap("05-project-bakery")

    // Scroll down briefly to check Earlier / Friday Prep, then scroll back up
    await swipeUp()
    await snap("05b-project-bakery-scrolled")
    await adb("shell", "input", "swipe", "540", "600", "540", "1750", "300")
    await sleep(600)
    nodes = await dumpUI()

    // Answer Pantry's oat milk question directly from Projects -> bakery (verifying #2050 F200!)
    const oatRow = findNode(nodes, (n) => /oat milk/i.test(txt(n)) && n.bounds[1] > 180)
    if (oatRow) {
      await tapNode(oatRow, "Pantry oat milk question from bakery")
      await sleep(900)
      nodes = await snap("06-pantry-question")
      const order12 = findNode(nodes, (n) => hasExact(n, /^Order 12 cartons$/i))
      if (order12) {
        const tAns1 = Date.now()
        await tapNode(order12, "Order 12 cartons")
        await waitUntilGone((n) => hasExact(n, /^Order 12 cartons$/i), 20_000, "Pantry form dismissed")
        timings.answer_pantry_ms = Date.now() - tAns1
        await sleep(1200)
        nodes = await snap("07-after-pantry-answer")
      }
    }

    // Open Issues inside bakery to check Done vs Closed on I-3
    const issuesBtn = findNode(nodes, (n) => /\bIssues\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
    if (issuesBtn) {
      await tapNode(issuesBtn, "bakery Issues")
      await sleep(900)
      nodes = await snap("08-bakery-issues")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }

  // === 3. Attention tab -> open Menu's I-1 cutoff question -> test offline on Answer screen -> reconnect & answer with note ===
  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("09-attention-tab")

  const cutoffItem = findNode(nodes, (n) => /pickup cutoff/i.test(txt(n)) && n.bounds[1] > 180)
  if (cutoffItem) {
    await tapNode(cutoffItem, "Open Menu pickup cutoff question")
    await sleep(900)
    nodes = await snap("10-menu-question-form")

    // Test what happens on Answer screen when network drops for 18 s and user taps 15:00 while offline!
    say("=== OFFLINE TEST ON ANSWER SCREEN (18s) ===")
    await setNetwork(false)
    await sleep(18_000)
    nodes = await snap("10a-answer-screen-offline-18s")
    const btn15Off = findNode(nodes, (n) => hasExact(n, /^15:00$/i))
    note("answer_btn15_enabled_while_offline", btn15Off?.enabled ?? null)
    if (btn15Off) {
      await tapNode(btn15Off, "Tap 15:00 while offline")
      await sleep(2500)
      nodes = await snap("10b-answer-tapped-offline")
    }

    // Reconnect before giving the real answer with custom note
    await setNetwork(true)
    await waitAndroidNetUp(30_000)
    await sleep(4000)
    nodes = await snap("10c-answer-screen-after-reconnect")

    // If still on Answer screen, type custom note and press 15:00
    const noteField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
    if (noteField) {
      await tapNode(noteField, "Notes for Menu")
      await sleep(400)
      await typeText("Mention Gate 4 on the counter sheet")
      await sleep(500)
      await back()
      await sleep(400)
      nodes = await snap("10d-menu-question-typed")
    }
    const btn15 = findNode(nodes, (n) => hasExact(n, /^15:00$/i))
    if (btn15) {
      const tAns2 = Date.now()
      await tapNode(btn15, "Choose 15:00 (online)")
      await waitUntilGone((n) => hasExact(n, /^15:00$/i), 20_000, "Menu form submitted")
      timings.answer_menu_ms = Date.now() - tAns2
      await sleep(2000)
      nodes = await snap("11-attention-after-answer")
    }
  }

  // Check Agents home now with 0 open Attention items (verify F174 fix: no green "Nothing needs you" above replies!)
  nodes = await tapTab(nodes, "Agents")
  await sleep(1800)
  nodes = await snap("12-home-zero-attention")

  // === 4. Open Menu colleague chat -> check Changes on bakery (has origin remote -> check publish button!) ===
  const menuRow = findNode(nodes, (n) => n.rid === "agent-Menu" || (/\bMenu\b/.test(txt(n)) && !/bakery/i.test(n.text) && n.bounds[1] > 180 && n.bounds[1] < 1900))
  if (menuRow) {
    await tapNode(menuRow, "Open Menu chat")
    await waitFor((n) => /15:00|cutoff\.txt|menu\.md|file/i.test(txt(n)), 20_000, "Menu chat loaded")
    await sleep(900)
    nodes = await snap("13-menu-chat-after-answer")

    // Check Changes on bakery (WITH origin remote -> verify publish button + diff!)
    const filesPill = findNode(nodes, (n) => /\d+\s+files?/i.test(txt(n)) && n.bounds[1] > 260)
    if (filesPill) {
      const tChanges = Date.now()
      await tapNode(filesPill, "Open bakery Changes")
      await waitFor((n) => /menu\.md|cutoff\.txt/i.test(txt(n)), 15_000, "bakery changes")
      timings.open_bakery_changes_ms = Date.now() - tChanges
      await sleep(800)
      nodes = await snap("14-bakery-changes-with-remote")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }

  // === 5. Open Vibest/bakery lead chat -> expand steps -> attach WIDE chalkboard photo -> 68s SIGNAL LOSS #1 ===
  nodes = await dumpUI()
  const leadRow = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || (leadPattern.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900))
  if (leadRow) {
    const tLead = Date.now()
    await tapNode(leadRow, "Open Vibest/bakery lead chat")
    await waitFor((n) => /Menu|chalkboard|steps/i.test(txt(n)), 20_000, "Lead chat loaded")
    timings.open_lead_chat_ms = Date.now() - tLead
    await sleep(800)
    nodes = await snap("15-lead-chat")

    // Expand tool steps or waiting messages if present
    const stepsBtn = findNode(nodes, (n) => /steps|messages waiting/i.test(txt(n)) && n.bounds[1] > 250)
    if (stepsBtn) {
      await tapNode(stepsBtn, "Expand steps/waiting")
      await sleep(700)
      nodes = await snap("15b-lead-expanded")
      await tapNode(stepsBtn, "Collapse steps/waiting")
      await sleep(500)
      nodes = await dumpUI()
    }

    // Attach wide 1200x400 chalkboard-wide.png
    nodes = await attachPhoto(nodes, "chalkboard-wide.png", "16-chalkboard")
    nodes = await snap("17-chalkboard-attached")

    // Tap attached photo thumbnail BEFORE sending (F67 pre-send full preview!)
    const thumb = findNode(nodes, (n) => /Image chalkboard-wide\.png/i.test(txt(n)))
    if (thumb) {
      await tapNode(thumb, "Preview chalkboard thumbnail before send")
      await sleep(900)
      await snap("17b-chalkboard-pre-send-preview")
      await back()
      await sleep(600)
      nodes = await dumpUI()
    }

    // Draft caption WITHOUT sending yet
    const msgInput = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (msgInput) {
      await tapNode(msgInput, "Lead message composer")
      await sleep(400)
      await typeText("Check this chalkboard photo and add Gate 4 to menu.md")
      await sleep(600)
      await back()
      await sleep(500)
      nodes = await snap("18-draft-with-chalkboard-before-offline")
    }

    // Rotate screenrecord to part 2 before 68s offline window
    await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
    await sleep(1200)
    try { rec1?.kill() } catch {}
    rec2 = startRec("/sdcard/phone-part2.mp4")

    // === SIGNAL LOSS #1: 68 seconds (Wi-Fi + mobile data OFF) ===
    say("=== SIGNAL LOSS #1: 68s offline mid-draft with chalkboard photo ===")
    const tOff = Date.now()
    await setNetwork(false)
    await sleep(6000)
    nodes = await snap("19a-offline-6s")
    await sleep(30_000)
    nodes = await snap("19b-offline-36s")
    await sleep(33_000)
    nodes = await snap("19c-offline-69s")
    timings.offline1_duration_ms = Date.now() - tOff

    // Navigate Back to Agents and reopen Vibest/bakery while STILL offline!
    nodes = await navUp(nodes)
    await sleep(800)
    nodes = await snap("19d-offline-agents-list")
    const leadOff = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || (leadPattern.test(txt(n)) && n.bounds[1] > 180))
    if (leadOff) {
      await tapNode(leadOff, "Reopen lead while offline")
      await sleep(1000)
      nodes = await snap("19e-offline-reopened-chat")
    }

    // === SIGNAL RETURNS #1 ===
    say("=== SIGNAL RETURNS #1 ===")
    const tBack = Date.now()
    await setNetwork(true)
    timings.reconnect1_net_up_ms = await waitAndroidNetUp(30_000)
    await waitUntilGone((n) => /no internet|offline|last seen|does not answer|reconnect/i.test(txt(n)), 45_000, "offline banner #1")
    timings.reconnect1_banner_cleared_ms = Date.now() - tBack
    await sleep(1000)
    nodes = await snap("20-reconnected-draft-check")

    const hasDraftText = nodes.some((n) => /Gate 4|chalkboard/i.test(n.text))
    const hasDraftImg = nodes.some((n) => /Image chalkboard-wide/i.test(txt(n)))
    note("draft_text_survived_offline_nav", hasDraftText)
    note("draft_photo_survived_offline_nav", hasDraftImg)

    if (!hasDraftImg) {
      say("Re-attaching chalkboard-wide.png after offline navigation")
      nodes = await attachPhoto(nodes, "chalkboard-wide.png", "20b-reattach")
    }
    if (!hasDraftText) {
      const mi = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
      if (mi) {
        await tapNode(mi, "Retype caption")
        await sleep(300)
        await typeText("Check this chalkboard photo and add Gate 4 to menu.md")
        await sleep(500)
        await back()
        await sleep(400)
        nodes = await dumpUI()
      }
    }
    const sendBtn = findNode(nodes, (n) => n.rid === "send-or-stop" || hasExact(n, /^Send$/i))
    if (sendBtn && sendBtn.enabled) {
      const tSend = Date.now()
      await tapNode(sendBtn, "Send chalkboard photo + caption")
      await waitFor((n) => /saw the photo|updated menu\.md/i.test(txt(n)), 35_000, "Chalkboard photo reply")
      timings.send_chalkboard_reply_ms = Date.now() - tSend
      await sleep(900)
      nodes = await snap("21-chalkboard-sent-and-replied")

      // Tap sent wide chalkboard photo in chat to inspect full lightbox!
      const sentPic = findNode(nodes, (n) => /Image chalkboard-wide\.png/i.test(txt(n)))
      if (sentPic) {
        await tapNode(sentPic, "Open sent chalkboard photo lightbox")
        await sleep(900)
        await snap("21b-chalkboard-sent-lightbox")
        await back()
        await sleep(600)
      }
    }
    nodes = await navUp(await dumpUI())
  }

  // === 6. Start a new agent from Issue I-2 (check Model sheet compactness with 2 models!) & move I-1 to In review ===
  nodes = await tapTab(nodes, "Projects")
  const bakery2 = findNode(nodes, (n) => /\bbakery\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (bakery2) {
    await tapNode(bakery2, "bakery project")
    await sleep(800)
    nodes = await dumpUI()
    const issuesBtn2 = findNode(nodes, (n) => /\bIssues\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
    if (issuesBtn2) {
      await tapNode(issuesBtn2, "bakery Issues")
      await sleep(900)
      nodes = await dumpUI()

      // 6a. Issue I-2 -> Start an agent -> open Model picker (verify F199 compact sheet) -> choose Local Fast -> Start agent
      const i2 = findNode(nodes, (n) => /almond croissant|I-2/i.test(txt(n)) && n.bounds[1] > 180)
      if (i2) {
        await tapNode(i2, "Issue I-2")
        await sleep(800)
        nodes = await snap("22-issue-i2-detail")

        const startIssueBtn = findNode(nodes, (n) => /Start an agent/i.test(txt(n)))
        if (startIssueBtn) {
          await tapNode(startIssueBtn, "Start an agent on I-2")
          await sleep(900)
          nodes = await snap("23-new-agent-from-i2")

          const modelRow = findNode(nodes, (n) => n.rid === "model" || /^Model/i.test(txt(n)))
          if (modelRow) {
            await tapNode(modelRow, "Open Model picker")
            await sleep(700)
            nodes = await snap("23b-model-picker-sheet")
            const fastOpt = findNode(nodes, (n) => /Local Fast/i.test(txt(n)))
            if (fastOpt) {
              await tapNode(fastOpt, "Choose Local Fast")
              await sleep(600)
            } else {
              await back()
            }
            nodes = await dumpUI()
          }

          const startBtn = findNode(nodes, (n) => n.rid === "start-agent" || hasExact(n, /^Start agent$/i))
          if (startBtn && startBtn.enabled) {
            const tI2 = Date.now()
            await tapNode(startBtn, "Start agent on I-2")
            await waitFor((n) => /allergens\.md|tree-nut/i.test(txt(n)), 35_000, "I-2 agent reply")
            timings.start_agent_i2_ms = Date.now() - tI2
            await sleep(900)
            nodes = await snap("24-i2-agent-replied")
            nodes = await navUp(nodes)
            await sleep(800)
            nodes = await snap("24b-issue-i2-linked")
          }
        }
        nodes = await navUp(await dumpUI())
      }

      // 6b. Issue I-1 -> move status to In review + Signal loss #2 (15s) while on I-1
      nodes = await dumpUI()
      const i1 = findNode(nodes, (n) => /pickup cutoff|I-1/i.test(txt(n)) && n.bounds[1] > 180)
      if (i1) {
        await tapNode(i1, "Issue I-1")
        await sleep(800)
        nodes = await snap("25-issue-i1-before-move")

        const statusBtn = findNode(nodes, (n) => /In progress|Status/i.test(txt(n)) && n.clickable)
        if (statusBtn) {
          await tapNode(statusBtn, "Status picker on I-1")
          await sleep(700)
          nodes = await snap("25b-issue-status-sheet")
          const inRev = findNode(nodes, (n) => /In review/i.test(txt(n)))
          if (inRev) {
            const tMove = Date.now()
            await tapNode(inRev, "Move I-1 to In review")
            await waitFor((n) => /In review/i.test(txt(n)), 15_000, "I-1 moved to In review")
            timings.move_issue_ms = Date.now() - tMove
            await sleep(800)
            nodes = await snap("26-issue-i1-in-review")
          }
        }

        // Signal loss #2 (15 s) while viewing Issue I-1
        say("=== SIGNAL LOSS #2 (15s) on Issue I-1 ===")
        await setNetwork(false)
        await sleep(15_000)
        nodes = await snap("26b-issue-i1-offline")
        const tRec2 = Date.now()
        await setNetwork(true)
        timings.reconnect2_net_up_ms = await waitAndroidNetUp(30_000)
        await waitUntilGone((n) => /no internet|offline|last seen|does not answer/i.test(txt(n)), 30_000, "offline banner #2")
        timings.reconnect2_banner_cleared_ms = Date.now() - tRec2
        await sleep(800)
        await snap("26c-issue-i1-reconnected")
        nodes = await navUp(await dumpUI())
      }
      nodes = await navUp(await dumpUI())
    }
    nodes = await navUp(await dumpUI())
  }

  // Rotate screenrecord to part 3
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1200)
  try { rec2?.kill() } catch {}
  rec3 = startRec("/sdcard/phone-part3.mp4")

  // === 7. Unsent draft + Computer-side vibest server restart --yes + Force-stop cold relaunch ===
  nodes = await tapTab(await dumpUI(), "Agents")
  const leadAgain = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || (leadPattern.test(txt(n)) && n.bounds[1] > 180))
  if (leadAgain) {
    await tapNode(leadAgain, "Open Vibest/bakery for restart + draft test")
    await sleep(800)
    nodes = await dumpUI()
    const comp = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (comp) {
      await tapNode(comp, "Type unsent draft")
      await sleep(300)
      await typeText("Remember to lock the back door before 17:00")
      await sleep(500)
      await back()
      await sleep(400)
    }
    await snap("27-before-server-restart")

    say("=== Computer-side vibest server restart --yes ===")
    const tSrv = Date.now()
    const srvRes = await sh("vibest", ["server", "restart", "--yes"])
    fs.writeFileSync(path.join(OUT, "server-restart.txt"), `exit=${srvRes.code}\n${srvRes.out}\n`)
    await sleep(6000)
    timings.server_restart_total_ms = Date.now() - tSrv
    nodes = await snap("28-after-server-restart")
    note("draft_survived_server_restart", nodes.some((n) => /lock the back door/i.test(n.text)))

    // Force-stop Android app and cold relaunch -> measure paired cold launch & draft survival!
    say("=== Force-stop & cold relaunch ===")
    await adb("shell", "am", "force-stop", APP)
    await sleep(1000)
    const tCold = Date.now()
    await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
    await waitFor((n) => /Vibest\/bakery|Menu|bakery/i.test(txt(n)), 45_000, "Paired cold relaunch")
    timings.paired_cold_relaunch_ms = Date.now() - tCold
    await sleep(1000)
    nodes = await snap("29-cold-relaunch-home")

    const leadPost = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || (leadPattern.test(txt(n)) && n.bounds[1] > 180))
    if (leadPost) {
      await tapNode(leadPost, "Reopen Vibest/bakery after force-stop")
      await sleep(900)
      nodes = await snap("30-draft-after-force-stop")
      note("draft_survived_force_stop", nodes.some((n) => /lock the back door/i.test(n.text)))
    }
  }
} finally {
  await setNetwork(true).catch(() => {})
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1500)
  for (const r of [rec1, rec2, rec3]) {
    try { r?.kill() } catch {}
  }
  for (const f of ["phone-part1.mp4", "phone-part2.mp4", "phone-part3.mp4"]) {
    await adb("pull", `/sdcard/${f}`, path.join(OUT, f))
  }
  fs.writeFileSync(path.join(OUT, "phone-timings.json"), JSON.stringify(timings, null, 2) + "\n")
  fs.writeFileSync(path.join(OUT, "phone-notes.json"), JSON.stringify(notes, null, 2) + "\n")
  fs.writeFileSync(
    path.join(OUT, "phone-ui-texts.txt"),
    uiLog
      .map(
        (s) =>
          `=== ${s.name} ===\n` +
          s.items
            .map(
              (i) =>
                `${i.rid ? `[${i.rid}] ` : ""}${i.text || ""}${i.desc ? ` (desc: ${i.desc})` : ""}${i.enabled === false ? " [disabled]" : ""}`,
            )
            .join("\n"),
      )
      .join("\n\n") + "\n",
  )
  say("Android Round 35 Pass 2 finished.", JSON.stringify(timings))
}
