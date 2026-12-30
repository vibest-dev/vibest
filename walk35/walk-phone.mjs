// Round 35 Android away-from-the-desk walk on origin/main APK over live iroh.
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

const swipeUp = async () => {
  await adb("shell", "input", "swipe", "540", "1700", "540", "650", "300")
  await sleep(600)
}

const setNetwork = async (on) => {
  const mode = on ? "enable" : "disable"
  await adb("shell", "svc", "wifi", mode)
  await adb("shell", "svc", "data", mode)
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

const waitPeer = async (wanted, timeoutMs = 60_000) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if ((await peerConnected()) === wanted) return Date.now() - start
    await sleep(250)
  }
  return null
}

// Helper to pick a pushed photo via Vibest's '+' button -> Choose photos (or Choose files fallback)
const attachPhoto = async (nodes, fileName, snapPrefix) => {
  const addBtn =
    findNode(nodes, (n) => n.rid === "add-files") ??
    findNode(nodes, (n) => /attach|add file|add photo|\+/i.test(`${n.desc} ${n.rid} ${n.text}`) && n.bounds[1] > 900)
  if (!addBtn) {
    say(`WARNING: add-files button not found for ${fileName}`)
    return await dumpUI()
  }
  await tapNode(addBtn, "Attach (+)")
  await sleep(600)
  nodes = await snap(`${snapPrefix}-menu`, true)

  // Prefer Choose files so we can pick the exact filename reliably (or Choose photos for chalkboard)
  const wantPhotos = fileName.includes("chalkboard")
  const photosBtn = findNode(nodes, (n) => /choose photos/i.test(`${n.text} ${n.desc}`))
  const filesBtn = findNode(nodes, (n) => /choose files/i.test(`${n.text} ${n.desc}`))

  if (wantPhotos && photosBtn) {
    await tapNode(photosBtn, "Choose photos")
    await sleep(1800)
    nodes = await snap(`${snapPrefix}-picker`, true)
    // Look for a photo item in Android Photo Picker
    const photoItem =
      findAny(nodes, (n) => /photo|image|media item|taken on|chalkboard/i.test(`${n.desc} ${n.text}`) && n.clickable && n.bounds[1] > 280) ??
      findAny(nodes, (n) => n.pkg !== APP && n.clickable && n.bounds[1] > 350 && n.bounds[3] < 1600 && (n.bounds[2] - n.bounds[0]) > 180)
    if (photoItem) {
      await tapNode(photoItem, `Photo item for ${fileName}`)
      await sleep(700)
      nodes = await dumpUI()
      const confirmBtn = findAny(nodes, (n) => n.pkg !== APP && /^(Add|Done|Select)/i.test(`${n.text} ${n.desc}`) && n.clickable)
      if (confirmBtn) {
        await tapNode(confirmBtn, "Confirm photo selection")
        await sleep(1200)
        return await dumpUI()
      }
      await sleep(1000)
      const after = await dumpUI()
      if (after.some((n) => n.pkg === APP)) return after
    }
    say("Choose photos did not return to app, backing out to try Choose files")
    await back()
    await sleep(600)
    nodes = await dumpUI()
    const addAgain = findNode(nodes, (n) => n.rid === "add-files")
    if (addAgain) {
      await tapNode(addAgain, "Attach (+) retry")
      await sleep(600)
      nodes = await dumpUI()
    }
  }

  const filesBtn2 = findNode(nodes, (n) => /choose files/i.test(`${n.text} ${n.desc}`)) ?? filesBtn
  if (filesBtn2) {
    await tapNode(filesBtn2, "Choose files")
    await sleep(1800)
    nodes = await snap(`${snapPrefix}-files-picker`, true)
    let fileNode = findAny(nodes, (n) => n.text.includes(fileName) || n.desc.includes(fileName))
    if (!fileNode) {
      const roots = findAny(nodes, (n) => /show roots/i.test(`${n.desc} ${n.text}`))
      if (roots) {
        await tapNode(roots, "Show roots")
        await sleep(700)
        nodes = await dumpUI()
        const dl = findAny(nodes, (n) => /^Downloads$/i.test(n.text))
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

// Push both test photos to /sdcard/Pictures and /sdcard/Download and scan media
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
  childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1800000", "--time-limit", "178", file], {
    stdio: "ignore",
  })

let rec1 = startRec("/sdcard/phone-part1.mp4")
let rec2 = null

try {
  // === 1. Cold launch & pair via decoded QR link ===
  const tLaunch = Date.now()
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(`${n.text} ${n.desc}`), 60_000, "Connect screen")
  timings.cold_launch_ms = Date.now() - tLaunch
  let nodes = await snap("01-connect")

  const tLink = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go" || /connect to this/i.test(`${n.text} ${n.desc}`), 25_000, "Connect confirm")
  timings.link_to_confirm_ms = Date.now() - tLink
  nodes = await snap("02-connect-confirm")

  const goBtn = findNode(nodes, (n) => n.rid === "connect-go") ?? findNode(nodes, (n) => /^Connect$/i.test(n.text))
  const tPair = Date.now()
  await tapNode(goBtn, "Connect confirm")
  // Capture 350 ms after tap to see if Connect scan form flashes back (F97 check)
  await sleep(350)
  await snap("02b-right-after-connect")
  const leadPattern = /Weekend Menu|Lead Saturday bakery prep|Vibest\/bakery/i
  const paired = await waitFor((n) => /Weekend Menu|Lead Saturday|pickup cutoff|oat milk|bakery/i.test(`${n.text} ${n.desc}`), 45_000, "Agents home")
  timings.pair_to_home_ms = Date.now() - tPair
  await sleep(1000)
  nodes = await snap("03-home-with-questions")

  // === 2. Projects tab -> bakery (verify F200: project-level questions & Done label in Issues) ===
  const projTab = findNode(nodes, (n) => /^Projects$/i.test(`${n.text} ${n.desc}`))
  if (projTab) {
    await tapNode(projTab, "Projects tab")
    await sleep(800)
    nodes = await snap("04-projects-list")

    const bakeryRow = findNode(nodes, (n) => /\bbakery\b/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
    if (bakeryRow) {
      await tapNode(bakeryRow, "bakery project")
      await sleep(900)
      nodes = await snap("05-project-bakery")

      // Answer Pantry's oat milk question directly from inside Projects -> bakery (verifying #2050 F200!)
      const oatRow = findNode(nodes, (n) => /oat milk|Pantry/i.test(`${n.text} ${n.desc}`))
      if (oatRow) {
        await tapNode(oatRow, "Pantry oat milk question from bakery project")
        await sleep(900)
        nodes = await snap("06-pantry-question")
        const order12 = findNode(nodes, (n) => /Order 12 cartons/i.test(`${n.text} ${n.desc}`))
        if (order12) {
          const tAns1 = Date.now()
          await tapNode(order12, "Order 12 cartons")
          await sleep(1500)
          timings.answer_pantry_ms = Date.now() - tAns1
          nodes = await snap("07-after-pantry-answer")
        }
      }

      // Open Issues inside bakery to check status labels (I-3 Done vs Closed)
      nodes = await dumpUI()
      let issuesBtn = findNode(nodes, (n) => /^Issues/i.test(`${n.text} ${n.desc}`))
      if (!issuesBtn) {
        const pt = findNode(nodes, (n) => /^Projects$/i.test(`${n.text} ${n.desc}`))
        if (pt) {
          await tapNode(pt, "Projects tab")
          await sleep(700)
          nodes = await dumpUI()
          const br = findNode(nodes, (n) => /\bbakery\b/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
          if (br) {
            await tapNode(br, "bakery project")
            await sleep(700)
            nodes = await dumpUI()
          }
        }
        issuesBtn = findNode(nodes, (n) => /^Issues/i.test(`${n.text} ${n.desc}`))
      }
      if (issuesBtn) {
        await tapNode(issuesBtn, "bakery Issues")
        await sleep(900)
        nodes = await snap("08-bakery-issues")
        await back()
      }
    }
  }

  // === 3. Attention tab -> answer Menu's I-1 cutoff question WITH custom note ===
  nodes = await dumpUI()
  const attTab = findNode(nodes, (n) => /^Attention/i.test(`${n.text} ${n.desc}`))
  if (attTab) {
    await tapNode(attTab, "Attention tab")
    await sleep(900)
    nodes = await snap("09-attention-tab")
    const cutoffItem = findNode(nodes, (n) => /pickup cutoff|Menu/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
    if (cutoffItem) {
      await tapNode(cutoffItem, "Open Menu pickup cutoff question")
      await sleep(900)
      nodes = await snap("10-menu-question-form")

      // Fill custom text field ("Notes for Menu") + press primary choice "15:00"
      const noteField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
      if (noteField) {
        await tapNode(noteField, "Notes for Menu field")
        await sleep(400)
        await typeText("Mention Gate 4 on the counter sheet")
        await sleep(500)
        await adb("shell", "input", "keyevent", "111") // hide keyboard if needed
        await sleep(400)
        nodes = await snap("10b-menu-question-typed")
      }
      const btn15 = findNode(nodes, (n) => /^15:00$/i.test(`${n.text} ${n.desc}`))
      if (btn15) {
        const tAns2 = Date.now()
        await tapNode(btn15, "Choose 15:00")
        await sleep(2000)
        timings.answer_menu_ms = Date.now() - tAns2
        nodes = await snap("11-attention-after-answer")
      }
    }
  }

  // Check Agents home now that 0 Attention items remain (F174 check: no green "Nothing needs you" above replies!)
  const agentsTab = findNode(nodes, (n) => /^Agents$/i.test(`${n.text} ${n.desc}`))
  if (agentsTab) {
    await tapNode(agentsTab, "Agents tab")
    await sleep(1800)
    nodes = await snap("12-home-zero-attention")
  }

  // === 4. Open Weekend Menu lead chat -> inspect steps, sender link, Changes (bakery has origin remote) ===
  const leadRow =
    findNode(nodes, (n) => leadPattern.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180) ??
    findNode(nodes, (n) => /^agent-/.test(n.rid))
  if (leadRow) {
    const tOpenLead = Date.now()
    await tapNode(leadRow, "Open Weekend Menu chat")
    await waitFor((n) => /Menu|chalkboard|cutoff|message/i.test(`${n.text} ${n.desc}`), 20_000, "Lead chat loaded")
    timings.open_lead_chat_ms = Date.now() - tOpenLead
    await sleep(800)
    nodes = await snap("13-lead-chat")

    // Tap Menu's sender link or helper strip if present, else open Changes from bakery
    const menuLink = findNode(nodes, (n) => /\bMenu\b/.test(`${n.text} ${n.desc}`) && n.bounds[1] > 260 && n.bounds[1] < 1850)
    if (menuLink) {
      await tapNode(menuLink, "Open Menu colleague chat")
      await sleep(1100)
      nodes = await snap("14-menu-colleague-chat")

      // Tap changed files pill on Menu (bakery has origin remote -> check publish button & diff)
      const filesPill = findNode(nodes, (n) => /file|\+\d/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 260)
      if (filesPill) {
        const tChanges = Date.now()
        await tapNode(filesPill, "Open bakery Changes")
        await waitFor((n) => /menu\.md|cutoff\.txt/i.test(`${n.text} ${n.desc}`), 15_000, "bakery changes")
        timings.open_bakery_changes_ms = Date.now() - tChanges
        await sleep(800)
        nodes = await snap("15-bakery-changes")
        await back()
      }
      await back()
      await sleep(800)
      nodes = await dumpUI()
    }

    // Ensure we are back in Weekend Menu chat
    if (!findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")) {
      const lr2 = findNode(nodes, (n) => leadPattern.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
      if (lr2) {
        await tapNode(lr2, "Re-open Weekend Menu chat")
        await sleep(900)
        nodes = await dumpUI()
      }
    }

    // === 5. Attach wide chalkboard photo -> preview thumbnail -> type caption -> 68s SIGNAL LOSS #1 ===
    nodes = await attachPhoto(nodes, "chalkboard-wide.png", "16-chalkboard")
    nodes = await snap("17-chalkboard-attached")

    // Tap the attached photo thumbnail before sending (F67 pre-send full preview check!)
    const thumb = findNode(nodes, (n) => /chalkboard|preview|photo|image/i.test(`${n.desc} ${n.rid}`) && n.bounds[1] > 1300)
    if (thumb) {
      await tapNode(thumb, "Preview attached chalkboard thumbnail")
      await sleep(900)
      await snap("17b-chalkboard-pre-send-preview")
      await back()
      await sleep(700)
      nodes = await dumpUI()
    }

    // Type caption WITHOUT sending yet
    const msgInput = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (msgInput) {
      await tapNode(msgInput, "Message composer")
      await sleep(400)
      await typeText("Check this chalkboard photo and add Gate 4 to menu.md")
      await sleep(600)
      // Dismiss soft keyboard so full chat + thumbnail + composer are visible
      await back()
      await sleep(500)
      nodes = await snap("18-draft-with-photo-before-offline")
    }

    // Switch screenrecord to part 2 before the 68-second offline wait
    await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
    await sleep(1200)
    rec1.kill()
    rec2 = startRec("/sdcard/phone-part2.mp4")

    // === SIGNAL LOSS #1: Wi-Fi + mobile data OFF for 68 seconds ===
    say("=== SIGNAL LOSS #1: disabling wifi + data for 68s ===")
    const tOff = Date.now()
    await setNetwork(false)
    await sleep(5000)
    nodes = await snap("19a-offline-5s")
    await sleep(30_000)
    nodes = await snap("19b-offline-35s")
    await sleep(33_000)
    nodes = await snap("19c-offline-68s")
    timings.offline1_duration_ms = Date.now() - tOff

    // Navigate Back to Agents and reopen Weekend Menu while STILL OFFLINE to check offline reading & draft persistence!
    await back()
    await sleep(900)
    nodes = await snap("19d-offline-agents-list")
    const leadOffline = findNode(nodes, (n) => leadPattern.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
    if (leadOffline) {
      await tapNode(leadOffline, "Reopen Weekend Menu while offline")
      await sleep(1000)
      nodes = await snap("19e-offline-reopened-chat")
    }

    // === SIGNAL RETURNS ===
    say("=== SIGNAL RETURNS #1: enabling wifi + data ===")
    const tBack = Date.now()
    await setNetwork(true)
    const peerMs = await waitPeer(true, 60_000)
    timings.reconnect1_peer_ms = peerMs
    const goneRes = await waitUntilGone((n) => /no internet|offline|last seen|does not answer|reconnect/i.test(`${n.text} ${n.desc}`), 45_000, "offline banner")
    timings.reconnect1_banner_cleared_ms = Date.now() - tBack
    await sleep(700)
    nodes = await snap("20-reconnected-draft-check")

    // If reopening offline cleared the attachment or draft, note it and re-attach/send so we still test photo delivery!
    const hasDraft = nodes.some((n) => /Gate 4|chalkboard/i.test(n.text))
    note("draft_survived_offline_nav", hasDraft)
    const sendBtn =
      findNode(nodes, (n) => n.rid === "send" || /^Send$/i.test(`${n.text} ${n.desc}`)) ??
      findNode(nodes, (n) => n.clickable && n.bounds[0] > 860 && n.bounds[1] > 1800)
    if (sendBtn && sendBtn.enabled && hasDraft) {
      const tSendPhoto = Date.now()
      await tapNode(sendBtn, "Send chalkboard photo + caption")
      await waitFor((n) => /saw the photo|updated menu\.md/i.test(`${n.text} ${n.desc}`), 35_000, "Chalkboard photo reply")
      timings.send_photo_reply_ms = Date.now() - tSendPhoto
      await sleep(900)
      nodes = await snap("21-chalkboard-sent-and-replied")
    } else {
      say("Re-attaching chalkboard photo after offline nav check to verify photo send")
      nodes = await attachPhoto(nodes, "chalkboard-wide.png", "20b-reattach")
      const mi = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
      if (mi && !hasDraft) {
        await tapNode(mi, "Retype chalkboard caption")
        await sleep(300)
        await typeText("Check this chalkboard photo and add Gate 4 to menu.md")
        await sleep(500)
      }
      nodes = await dumpUI()
      const sb2 =
        findNode(nodes, (n) => n.rid === "send" || /^Send$/i.test(`${n.text} ${n.desc}`)) ??
        findNode(nodes, (n) => n.clickable && n.bounds[0] > 860 && n.bounds[1] > 1200)
      if (sb2) {
        const tSendPhoto = Date.now()
        await tapNode(sb2, "Send chalkboard photo + caption")
        await waitFor((n) => /saw the photo|updated menu\.md/i.test(`${n.text} ${n.desc}`), 35_000, "Chalkboard photo reply")
        timings.send_photo_reply_ms = Date.now() - tSendPhoto
        await sleep(900)
        nodes = await snap("21-chalkboard-sent-and-replied")
      }
    }

    // Tap the sent photo in Chat to check post-send lightbox
    const sentPic = findNode(nodes, (n) => /chalkboard|photo|image/i.test(`${n.desc} ${n.rid}`) && n.bounds[1] > 300 && n.bounds[1] < 1850)
    if (sentPic) {
      await tapNode(sentPic, "Open sent chalkboard photo")
      await sleep(800)
      await snap("21b-sent-photo-lightbox")
      await back()
      await sleep(600)
    }

    await back()
    await sleep(700)
  }

  // === 6. Start a new agent from Issue I-2 (and check Model picker compactness!) ===
  nodes = await dumpUI()
  const pt2 = findNode(nodes, (n) => /^Projects$/i.test(`${n.text} ${n.desc}`))
  if (pt2) {
    await tapNode(pt2, "Projects tab")
    await sleep(700)
    nodes = await dumpUI()
    const br = findNode(nodes, (n) => /\bbakery\b/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
    if (br) {
      await tapNode(br, "bakery project")
      await sleep(700)
      nodes = await dumpUI()
      const ib = findNode(nodes, (n) => /^Issues/i.test(`${n.text} ${n.desc}`))
      if (ib) {
        await tapNode(ib, "bakery Issues")
        await sleep(800)
        nodes = await dumpUI()
        const i2 = findNode(nodes, (n) => /almond croissant|I-2/i.test(`${n.text} ${n.desc}`))
        if (i2) {
          await tapNode(i2, "Issue I-2")
          await sleep(800)
          nodes = await snap("22-issue-i2-detail")
          const startFromIssue = findNode(nodes, (n) => /Start an agent/i.test(`${n.text} ${n.desc}`))
          if (startFromIssue) {
            await tapNode(startFromIssue, "Start an agent from I-2")
            await sleep(900)
            nodes = await snap("23-new-agent-from-i2")

            // Inspect Model picker (verify #2050 F199 compact sheet fix with 2 models!)
            const modelPill = findNode(nodes, (n) => /\bLocal\b|Model/i.test(`${n.text} ${n.desc}`) && n.clickable)
            if (modelPill) {
              await tapNode(modelPill, "Open Model picker")
              await sleep(700)
              nodes = await snap("23b-model-picker-sheet")
              const localOpt = findNode(nodes, (n) => /Local Fast/i.test(`${n.text} ${n.desc}`)) ?? findNode(nodes, (n) => /\bLocal\b/i.test(`${n.text} ${n.desc}`))
              if (localOpt) {
                await tapNode(localOpt, "Choose Local Fast")
                await sleep(600)
              } else {
                await back()
              }
              nodes = await dumpUI()
            }

            const startBtn = findNode(nodes, (n) => /^Start$/i.test(`${n.text} ${n.desc}`) || n.rid === "start-agent")
            if (startBtn) {
              const tStartI2 = Date.now()
              await tapNode(startBtn, "Start agent on I-2")
              await waitFor((n) => /allergens\.md|tree-nut/i.test(`${n.text} ${n.desc}`), 35_000, "I-2 agent reply")
              timings.start_agent_i2_ms = Date.now() - tStartI2
              await sleep(800)
              nodes = await snap("24-i2-agent-replied")
              await back()
              await sleep(800)
              nodes = await snap("24b-issue-i2-linked")
              await back()
              await sleep(600)
            }
          }
        }
      }
    }
  }

  // === 7. Move Issue I-1 to In review + SIGNAL LOSS #2 on Issue page ===
  nodes = await dumpUI()
  const i1 = findNode(nodes, (n) => /pickup cutoff|I-1/i.test(`${n.text} ${n.desc}`))
  if (i1) {
    await tapNode(i1, "Issue I-1")
    await sleep(800)
    nodes = await snap("25-issue-i1-before-move")

    const statusBtn = findNode(nodes, (n) => /In progress|Status/i.test(`${n.text} ${n.desc}`) && n.clickable)
    if (statusBtn) {
      await tapNode(statusBtn, "Status picker on I-1")
      await sleep(700)
      nodes = await snap("25b-issue-status-sheet")
      const inRev = findNode(nodes, (n) => /In review/i.test(`${n.text} ${n.desc}`))
      if (inRev) {
        const tMove = Date.now()
        await tapNode(inRev, "Move I-1 to In review")
        await waitFor((n) => /In review/i.test(`${n.text} ${n.desc}`), 15_000, "I-1 moved")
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
    timings.reconnect2_peer_ms = await waitPeer(true, 45_000)
    await waitUntilGone((n) => /no internet|offline|last seen|does not answer/i.test(`${n.text} ${n.desc}`), 30_000, "offline banner #2")
    timings.reconnect2_banner_cleared_ms = Date.now() - tRec2
    await sleep(700)
    await snap("26c-issue-i1-reconnected")
    await back()
    await sleep(600)
    await back()
    await sleep(600)
  }

  // === 8. Top-level New agent -> switch project to events + attach 2nd photo (allergen-card.png) ===
  nodes = await dumpUI()
  const at3 = findNode(nodes, (n) => /^Agents$/i.test(`${n.text} ${n.desc}`))
  if (at3) {
    await tapNode(at3, "Agents tab")
    await sleep(800)
    nodes = await dumpUI()
  }
  const fab = findNode(nodes, (n) => /new agent|start|compose/i.test(`${n.desc} ${n.rid} ${n.text}`) && n.bounds[1] > 1500)
  if (fab) {
    await tapNode(fab, "New agent FAB")
    await sleep(800)
    nodes = await snap("27-new-agent-top")

    // Pick project: events
    const projPill = findNode(nodes, (n) => /\bbakery\b|\bevents\b/i.test(`${n.text} ${n.desc}`) && n.clickable)
    if (projPill) {
      await tapNode(projPill, "Project picker")
      await sleep(700)
      nodes = await snap("27b-project-picker")
      const evOpt = findNode(nodes, (n) => /\bevents\b/i.test(`${n.text} ${n.desc}`))
      if (evOpt) {
        await tapNode(evOpt, "Choose events project")
        await sleep(600)
        nodes = await dumpUI()
      }
    }

    // Attach 2nd photo (allergen-card.png)
    nodes = await attachPhoto(nodes, "allergen-card.png", "27c-allergen")
    const taskField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
    if (taskField) {
      await tapNode(taskField, "New agent task input")
      await sleep(300)
      await typeText("List the almond tasting notice in tasting.md")
      await sleep(500)
      await back()
      await sleep(500)
    }
    nodes = await snap("28-new-agent-events-ready")
    const startEv = findNode(nodes, (n) => /^Start$/i.test(`${n.text} ${n.desc}`) || n.rid === "start-agent")
    if (startEv) {
      const tStartEv = Date.now()
      await tapNode(startEv, "Start events agent with photo")
      await waitFor((n) => /tasting\.md|saw the photo/i.test(`${n.text} ${n.desc}`), 35_000, "events agent reply")
      timings.start_events_photo_agent_ms = Date.now() - tStartEv
      await sleep(900)
      nodes = await snap("29-events-agent-replied")
      // Check Changes on local-only events repo (verify #2059 hides publish button without remote!)
      const evChanges = findNode(nodes, (n) => /file|\+\d/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 260)
      if (evChanges) {
        await tapNode(evChanges, "Open events Changes")
        await sleep(900)
        await snap("29b-events-changes-no-remote")
        await back()
      }
      await back()
      await sleep(700)
    }
  }

  // === 9. Computer-side vibestd restart + Draft survival across force-stop relaunch + Earlier + Settings ===
  nodes = await dumpUI()
  const leadAgain = findNode(nodes, (n) => leadPattern.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
  if (leadAgain) {
    await tapNode(leadAgain, "Open Weekend Menu for draft + restart check")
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
    await snap("30-before-server-restart")

    say("=== Computer-side vibest server restart --yes ===")
    const tSrv = Date.now()
    await sh("vibest", ["server", "restart", "--yes"])
    timings.server_restart_peer_ms = await waitPeer(true, 60_000)
    timings.server_restart_total_ms = Date.now() - tSrv
    await sleep(2500)
    await snap("31-after-server-restart")

    // Force-stop Android app and cold relaunch -> verify paired cold launch & draft survival!
    say("=== Force-stop & cold relaunch ===")
    await adb("shell", "am", "force-stop", APP)
    await sleep(1000)
    const tCold = Date.now()
    await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
    await waitFor((n) => leadPattern.test(`${n.text} ${n.desc}`), 45_000, "Paired cold relaunch")
    timings.paired_cold_relaunch_ms = Date.now() - tCold
    await sleep(900)
    nodes = await snap("32-cold-relaunch-home")

    const leadPost = findNode(nodes, (n) => leadPattern.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
    if (leadPost) {
      await tapNode(leadPost, "Open Weekend Menu after relaunch")
      await sleep(900)
      nodes = await snap("33-draft-after-relaunch")
      note("draft_survived_force_stop", nodes.some((n) => /lock the back door/i.test(n.text)))
      await back()
      await sleep(600)
    }
  }

  // Check Projects -> bakery for Earlier (Friday Prep)
  nodes = await dumpUI()
  const pt3 = findNode(nodes, (n) => /^Projects$/i.test(`${n.text} ${n.desc}`))
  if (pt3) {
    await tapNode(pt3, "Projects tab for Earlier check")
    await sleep(700)
    nodes = await dumpUI()
    const br3 = findNode(nodes, (n) => /\bbakery\b/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 180)
    if (br3) {
      await tapNode(br3, "bakery project")
      await sleep(800)
      await swipeUp()
      await snap("34-bakery-earlier")
      await back()
      await sleep(600)
    }
  }

  // Settings & paired computer detail
  nodes = await dumpUI()
  const at4 = findNode(nodes, (n) => /^Agents$/i.test(`${n.text} ${n.desc}`))
  if (at4) {
    await tapNode(at4, "Agents tab for Settings")
    await sleep(600)
    nodes = await dumpUI()
  }
  const gear = findNode(nodes, (n) => /settings/i.test(`${n.desc} ${n.rid} ${n.text}`))
  if (gear) {
    await tapNode(gear, "Settings")
    await sleep(800)
    nodes = await snap("35-settings")
    const comp = findNode(nodes, (n) => /connected|ubuntu|fv-az|runner/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 220 && n.bounds[1] < 1300)
    if (comp) {
      await tapNode(comp, "Paired computer detail")
      await sleep(700)
      await snap("36-computer-detail")
    }
  }
} finally {
  await setNetwork(true).catch(() => {})
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1500)
  try { rec1?.kill() } catch {}
  try { rec2?.kill() } catch {}
  await adb("pull", "/sdcard/phone-part1.mp4", path.join(OUT, "phone-part1.mp4"))
  await adb("pull", "/sdcard/phone-part2.mp4", path.join(OUT, "phone-part2.mp4"))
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
  say("Android Round 35 walk finished.", JSON.stringify(timings))
}
