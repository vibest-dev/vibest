// Round 35 Pass 3: Answer forms (online + 30s offline test), wide chalkboard photo (pre-send lightbox, 38s offline + nav, post-send wide aspect + lightbox), bakery Changes, force-stop draft+photo survival, and server restart log capture.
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
  await adb("shell", "input", "text", s.replaceAll(" ", "%s"))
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

const attachChalkboard = async (nodes, snapPrefix) => {
  const addBtn = findNode(nodes, (n) => n.rid === "add-files") ?? findNode(nodes, (n) => /add photos|attach/i.test(txt(n)))
  if (!addBtn) return await dumpUI()
  await tapNode(addBtn, "Attach (+)")
  await sleep(600)
  nodes = await dumpUI()
  const filesBtn = findNode(nodes, (n) => /choose files/i.test(txt(n)))
  if (filesBtn) {
    await tapNode(filesBtn, "Choose files")
    await sleep(1800)
    nodes = await snap(`${snapPrefix}-picker`, true)
    let fileNode = findAny(nodes, (n) => n.text.includes("chalkboard-wide.png") || n.desc.includes("chalkboard-wide.png"))
    if (!fileNode) {
      const imgsChip = findAny(nodes, (n) => /^Images$/i.test(n.text.trim()))
      if (imgsChip) {
        await tapNode(imgsChip, "Images chip")
        await sleep(1200)
        nodes = await dumpUI()
        fileNode = findAny(nodes, (n) => n.text.includes("chalkboard-wide.png") || n.desc.includes("chalkboard-wide.png"))
      }
    }
    if (fileNode) {
      await tapNode(fileNode, "Select chalkboard-wide.png")
      await sleep(1300)
    } else {
      say("WARNING: chalkboard-wide.png not found in picker")
      await back()
    }
  }
  return await dumpUI()
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

// Push ONLY chalkboard-wide.png so it is at the top of Recent and Images!
await adb("push", path.join(PHOTOS, "chalkboard-wide.png"), "/sdcard/Pictures/chalkboard-wide.png")
await adb("push", path.join(PHOTOS, "chalkboard-wide.png"), "/sdcard/Download/chalkboard-wide.png")
await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", "file:///sdcard/Pictures/chalkboard-wide.png")
await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", "file:///sdcard/Download/chalkboard-wide.png")
await sleep(2000)

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

const rec1 = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-p3-1.mp4"], {
  stdio: "ignore",
})
let rec2 = null

try {
  // 1. Launch & pair
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, "Connect screen")
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  let nodes = await dumpUI()
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  await waitFor((n) => /pickup cutoff|oat milk|Vibest\/bakery/i.test(txt(n)), 45_000, "Agents home")
  await sleep(900)
  nodes = await snap("01-home")

  // 2. Projects -> bakery -> tap Pantry directly (exact rid/text) -> Answer Pantry's oat milk question!
  nodes = await tapTab(nodes, "Projects")
  const bakeryRow = findNode(nodes, (n) => /\bbakery\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (bakeryRow) {
    await tapNode(bakeryRow, "bakery project")
    await sleep(900)
    nodes = await snap("02-project-bakery")

    const pantryRow = findNode(nodes, (n) => n.rid === "agent-Pantry" || hasExact(n, /^Pantry$/i))
    if (pantryRow) {
      await tapNode(pantryRow, "Open Pantry from bakery project")
      await sleep(900)
      nodes = await snap("03-pantry-opened-from-project")
      const order12 = findNode(nodes, (n) => hasExact(n, /^Order 12 cartons$/i))
      if (order12) {
        const tAns1 = Date.now()
        await tapNode(order12, "Order 12 cartons")
        await waitUntilGone((n) => hasExact(n, /^Order 12 cartons$/i), 20_000, "Pantry question answered")
        timings.answer_pantry_ms = Date.now() - tAns1
        await sleep(1200)
        nodes = await snap("03b-after-pantry-answered")
      }
    }
    nodes = await navUp(await dumpUI())
  }

  // 3. Attention tab -> open Menu's I-1 cutoff question -> test 30s OFFLINE on Answer screen -> tap 15:00 offline -> reconnect -> answer with custom note!
  nodes = await tapTab(await dumpUI(), "Attention")
  nodes = await snap("04-attention-one-left")

  const cutoffRow = findNode(nodes, (n) => /^ask-/.test(n.rid) && /pickup cutoff/i.test(txt(n))) ?? findNode(nodes, (n) => /Which Saturday pickup cutoff/i.test(txt(n)) && n.bounds[1] > 180)
  if (cutoffRow) {
    await tapNode(cutoffRow, "Open Menu pickup cutoff Answer screen")
    await sleep(900)
    nodes = await snap("05-answer-screen-online")

    say("=== 30s OFFLINE TEST ON REAL ANSWER SCREEN ===")
    await setNetwork(false)
    await sleep(30_000)
    nodes = await snap("05a-answer-screen-offline-30s")
    const btn15Off = findNode(nodes, (n) => hasExact(n, /^15:00$/i))
    note("answer_screen_offline_banner_at_30s", nodes.some((n) => /no internet|offline|last seen|does not answer/i.test(txt(n))))
    note("answer_btn15_enabled_at_30s_offline", btn15Off?.enabled ?? null)
    if (btn15Off) {
      await tapNode(btn15Off, "Tap 15:00 while offline")
      await sleep(3000)
      nodes = await snap("05b-answer-tapped-while-offline")
    }

    say("=== RECONNECT ON ANSWER SCREEN ===")
    await setNetwork(true)
    timings.answer_reconnect_net_ms = await waitAndroidNetUp(30_000)
    await sleep(4500)
    nodes = await snap("05c-answer-screen-reconnected")

    const noteField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
    if (noteField) {
      await tapNode(noteField, "Notes for Menu")
      await sleep(400)
      await typeText("Mention Gate 4 on the counter sheet")
      await sleep(500)
      await back()
      await sleep(400)
      nodes = await snap("05d-answer-typed-online")
    }
    const btn15 = findNode(nodes, (n) => hasExact(n, /^15:00$/i))
    if (btn15) {
      const tAns2 = Date.now()
      await tapNode(btn15, "Tap 15:00 online")
      await waitUntilGone((n) => hasExact(n, /^15:00$/i), 20_000, "Menu answer submitted")
      timings.answer_menu_ms = Date.now() - tAns2
      await sleep(1800)
      nodes = await snap("06-attention-empty")
    }
  }

  // 4. Agents tab with 0 Attention items (verify F174 fix: no green "Nothing needs you" above replies!)
  nodes = await tapTab(await dumpUI(), "Agents")
  await sleep(1500)
  nodes = await snap("07-home-zero-attention")

  // 5. Open Menu colleague chat -> check answered reply + bakery Changes (with origin remote!)
  const menuRow = findNode(nodes, (n) => n.rid === "agent-Menu" || hasExact(n, /^Menu$/i))
  if (menuRow) {
    await tapNode(menuRow, "Open Menu chat")
    await waitFor((n) => /15:00|cutoff\.txt|file/i.test(txt(n)), 20_000, "Menu chat after answer")
    await sleep(900)
    nodes = await snap("08-menu-chat-answered")

    const filesPill = findNode(nodes, (n) => /\d+\s+files?/i.test(txt(n)) && n.bounds[1] > 260)
    if (filesPill) {
      const tChg = Date.now()
      await tapNode(filesPill, "Open Menu bakery Changes")
      await waitFor((n) => /menu\.md|cutoff\.txt/i.test(txt(n)), 15_000, "bakery changes")
      timings.open_bakery_changes_ms = Date.now() - tChg
      await sleep(800)
      nodes = await snap("09-bakery-changes")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(await dumpUI())
  }

  // Rotate video
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1000)
  try { rec1.kill() } catch {}
  rec2 = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-p3-2.mp4"], {
    stdio: "ignore",
  })

  // 6. Open Vibest/bakery lead -> attach WIDE chalkboard-wide.png -> preview thumbnail -> type caption -> 38s OFFLINE + nav -> reconnect -> send -> lightbox!
  nodes = await dumpUI()
  const leadRow = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))
  if (leadRow) {
    await tapNode(leadRow, "Open Vibest/bakery lead")
    await waitFor((n) => n.rid === "message" || /chalkboard|Menu/i.test(txt(n)), 20_000, "Lead chat")
    await sleep(900)
    nodes = await snap("10-lead-chat-after-menu-report")

    nodes = await attachChalkboard(nodes, "11-chalkboard")
    nodes = await snap("11b-chalkboard-attached")

    const thumb = findNode(nodes, (n) => /Image chalkboard-wide\.png/i.test(txt(n)))
    note("chalkboard_attached_in_composer", Boolean(thumb))
    if (thumb) {
      await tapNode(thumb, "Preview chalkboard thumbnail before send")
      await sleep(900)
      await snap("11c-chalkboard-pre-send-lightbox")
      await back()
      await sleep(600)
      nodes = await dumpUI()
    }

    const msgInput = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (msgInput) {
      await tapNode(msgInput, "Composer")
      await sleep(400)
      await typeText("Check this chalkboard photo and add Gate 4 to menu.md")
      await sleep(500)
      await back()
      await sleep(400)
      nodes = await snap("12-draft-with-chalkboard")
    }

    // 38s OFFLINE WITH PHOTO ATTACHED -> navigate away & back while offline!
    say("=== 38s OFFLINE WITH CHALKBOARD PHOTO IN COMPOSER ===")
    await setNetwork(false)
    await sleep(38_000)
    nodes = await snap("13a-offline-38s-with-photo")
    note("photo_visible_during_38s_offline", nodes.some((n) => /Image chalkboard-wide/i.test(txt(n))))

    nodes = await navUp(nodes)
    await sleep(800)
    nodes = await snap("13b-offline-agents-list")
    const leadOff = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))
    if (leadOff) {
      await tapNode(leadOff, "Reopen Vibest/bakery while offline")
      await sleep(1000)
      nodes = await snap("13c-offline-reopened-chat")
      note("draft_text_survived_offline_nav", nodes.some((n) => /Gate 4/i.test(n.text)))
      note("draft_photo_survived_offline_nav", nodes.some((n) => /Image chalkboard-wide/i.test(txt(n))))
    }

    // Reconnect and send chalkboard photo + caption!
    say("=== RECONNECT AND SEND WIDE CHALKBOARD PHOTO ===")
    const tRec = Date.now()
    await setNetwork(true)
    timings.reconnect_net_up_ms = await waitAndroidNetUp(30_000)
    await waitUntilGone((n) => /no internet|offline|last seen|does not answer/i.test(txt(n)), 45_000, "offline banner gone")
    timings.reconnect_banner_gone_ms = Date.now() - tRec
    await sleep(800)
    nodes = await snap("14-reconnected")

    if (!nodes.some((n) => /Image chalkboard-wide/i.test(txt(n)))) {
      say("Photo did not survive offline nav; re-attaching chalkboard-wide.png to test send + wide render")
      nodes = await attachChalkboard(nodes, "14b-reattach")
    }
    const sendBtn = findNode(nodes, (n) => n.rid === "send-or-stop" || hasExact(n, /^Send$/i))
    if (sendBtn && sendBtn.enabled) {
      const tSend = Date.now()
      await tapNode(sendBtn, "Send wide chalkboard photo + caption")
      await waitFor((n) => /I saw the photo|updated menu\.md/i.test(txt(n)), 35_000, "Wide chalkboard photo reply")
      timings.send_wide_chalkboard_ms = Date.now() - tSend
      await sleep(1000)
      nodes = await snap("15-wide-chalkboard-sent-in-chat")

      const sentPic = findNode(nodes, (n) => /Image chalkboard-wide\.png/i.test(txt(n)))
      if (sentPic) {
        await tapNode(sentPic, "Open sent wide chalkboard lightbox")
        await sleep(900)
        await snap("15b-wide-chalkboard-sent-lightbox")
        await back()
        await sleep(600)
        nodes = await dumpUI()
      }
    }

    // 7. Test unsent draft + photo across am force-stop relaunch (BEFORE any server restart!)
    nodes = await attachChalkboard(nodes, "16-force-stop-attach")
    const mi2 = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (mi2) {
      await tapNode(mi2, "Type draft before force-stop")
      await sleep(300)
      await typeText("Remember to lock the back door before 17:00")
      await sleep(500)
      await back()
      await sleep(400)
    }
    await snap("16b-before-force-stop")

    say("=== FORCE-STOP & COLD RELAUNCH (BEFORE SERVER RESTART) ===")
    await adb("shell", "am", "force-stop", APP)
    await sleep(1000)
    const tCold = Date.now()
    await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
    await waitFor((n) => /Vibest\/bakery/i.test(txt(n)), 45_000, "Cold relaunch home")
    timings.paired_cold_relaunch_ms = Date.now() - tCold
    await sleep(1000)
    nodes = await snap("17-after-force-stop-home")

    const leadPost = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))
    if (leadPost) {
      await tapNode(leadPost, "Reopen Vibest/bakery after force-stop")
      await sleep(900)
      nodes = await snap("18-after-force-stop-chat")
      note("draft_text_survived_force_stop", nodes.some((n) => /lock the back door/i.test(n.text)))
      note("draft_photo_survived_force_stop", nodes.some((n) => /Image chalkboard-wide/i.test(txt(n))))
    }
  }
} finally {
  await setNetwork(true).catch(() => {})
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1500)
  try { rec1?.kill() } catch {}
  try { rec2?.kill() } catch {}
  for (const f of ["phone-p3-1.mp4", "phone-p3-2.mp4"]) {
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
  say("Android Round 35 Pass 3 finished.", JSON.stringify(timings))
}
