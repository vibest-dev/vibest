// Round 39 phone + terminal walk on main (d654b0c06) over live iroh: Lines 18, 19, 24.
import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const APK = process.env.APK
const PICS = path.join(OUT, "pics")
const PHOTOS = path.join(OUT, "photos")
const APP = "dev.vibest.mobile"
const SHOP = path.join(process.env.HOME, "shop")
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
const vcmd = (args, cwd = SHOP) => sh("vibest", args, { cwd })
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
const findAny = (nodes, pred) => nodes.find((n) => n.bounds && pred(n))
const center = (b) => [Math.round((b[0] + b[2]) / 2), Math.round((b[1] + b[3]) / 2)]

const tapNode = async (node, label = "") => {
  if (!node?.bounds) throw new Error(`Missing node for tap: ${label}`)
  const [x, y] = center(node.bounds)
  say(`tap ${label || node.text || node.desc || node.rid} at ${x},${y}`)
  await adb("shell", "input", "tap", String(x), String(y))
}

const waitFor = async (pred, timeoutMs = 30_000, label = "condition") => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    const found = findNode(nodes, pred)
    if (found) return { ok: true, node: found, nodes, ms: Date.now() - start }
    await sleep(300)
  }
  say(`TIMEOUT waiting for: ${label}`)
  return { ok: false, nodes: await dumpUI(), ms: Date.now() - start }
}

const typeText = async (s) => adb("shell", "input", "text", s.replaceAll(" ", "%s"))
const back = async () => {
  await adb("shell", "input", "keyevent", "4")
  await sleep(750)
}
const navUp = async (nodes) => {
  const up = findNode(nodes, (n) => hasExact(n, /^(Navigate up|Back)$/i))
  if (up) {
    await tapNode(up, "Navigate up")
    await sleep(750)
    return await dumpUI()
  }
  await back()
  return await dumpUI()
}
const tapTab = async (nodes, tabName) => {
  const re = new RegExp(`^${tabName}(,|$)`, "i")
  const tab =
    findNode(nodes, (n) => re.test(n.desc.trim()) && n.bounds[1] > 2050) ??
    findNode(nodes, (n) => hasExact(n, new RegExp(`^${tabName}$`, "i")) && n.bounds[1] > 2050)
  if (!tab) {
    say(`WARN tab ${tabName} not found`)
    return nodes
  }
  await tapNode(tab, `${tabName} tab`)
  await sleep(900)
  return await dumpUI()
}

const clerkId = fs.readFileSync("/tmp/shop-clerk", "utf8").trim()
const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

// Push wide banner.png and portrait card.png into Android Downloads
await adb("push", path.join(PHOTOS, "card.png"), "/sdcard/Download/card.png")
await adb("push", path.join(PHOTOS, "banner.png"), "/sdcard/Download/banner.png")
await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", "file:///sdcard/Download/card.png")
await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", "file:///sdcard/Download/banner.png")
await sleep(1200)

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-r39.mp4"], {
  stdio: "ignore",
})

const attachDownloadFile = async (nodes, filename) => {
  const addBtn = findNode(nodes, (n) => n.rid === "add-files")
  if (!addBtn) return false
  await tapNode(addBtn, "Attach (+)")
  await sleep(600)
  let cur = await dumpUI()
  const filesBtn = findNode(cur, (n) => /choose files/i.test(txt(n)))
  if (!filesBtn) return false
  await tapNode(filesBtn, "Choose files")
  await sleep(1800)
  cur = await dumpUI()
  let fNode = findAny(cur, (n) => n.text.includes(filename) || n.desc.includes(filename))
  if (!fNode) {
    // Open DocumentsUI drawer -> Downloads or tap Downloads chip
    const dlChip = findAny(cur, (n) => /^Downloads$/i.test(n.text.trim()) || /Show roots/i.test(n.desc))
    if (dlChip) {
      await tapNode(dlChip, "Open Downloads/roots")
      await sleep(1000)
      cur = await dumpUI()
      const dlMenu = findAny(cur, (n) => /^Downloads$/i.test(n.text.trim()))
      if (dlMenu) {
        await tapNode(dlMenu, "Downloads folder")
        await sleep(1200)
        cur = await dumpUI()
      }
      fNode = findAny(cur, (n) => n.text.includes(filename) || n.desc.includes(filename))
    }
  }
  if (!fNode) {
    say(`WARN ${filename} not found in file picker; visible=${cur.filter((n) => n.text).slice(0, 12).map((n) => n.text).join(", ")}`)
    await back()
    return false
  }
  await tapNode(fNode, `Select ${filename}`)
  await sleep(1200)
  return true
}

try {
  // 1. Launch and pair over live iroh
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo|code/i.test(txt(n)), 60_000, "Connect screen")
  const tPair = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  let nodes = await dumpUI()
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  await waitFor((n) => /Bookshop Lead|Local Notes/i.test(txt(n)), 45_000, "Agents home")
  timings.pair_ms = Date.now() - tPair
  await sleep(1000)
  nodes = await snap("01-home-paired")

  // =========================================================================
  // LINE 19 FIRST (while Turn 1's 2-file write & publish button are right below reply)
  // =========================================================================
  const leadRow = findNode(nodes, (n) => /Bookshop Lead/i.test(txt(n)) && n.bounds[1] > 200)
  await tapNode(leadRow, "Open Bookshop Lead")
  await sleep(1200)
  nodes = await snap("02-lead-chat-initial")

  const filesChangedBtn = findNode(nodes, (n) => /\d+\s+files?/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (filesChangedBtn) {
    const tChanges = Date.now()
    await tapNode(filesChangedBtn, "Open Changes")
    await sleep(1400)
    timings.open_changes_ms = Date.now() - tChanges
    nodes = await snap("09-changes-open")
    await adb("shell", "input", "swipe", "540", "1700", "540", "650", "300")
    await sleep(700)
    nodes = await snap("09b-changes-scrolled")
    nodes = await navUp(nodes)
  } else {
    note("changes_pill_missing", true)
  }

  // Check [Commit, push and open a pull request] in shop (has origin remote) and press it!
  nodes = await dumpUI()
  const pubBtn = findNode(nodes, (n) => /Commit, push and open a pull request/i.test(txt(n)))
  note("shop_publish_btn_visible", Boolean(pubBtn))
  if (pubBtn) {
    const tPub = Date.now()
    await tapNode(pubBtn, "Commit, push and open a pull request")
    await waitFor((n) => /Committed the January pack files/i.test(txt(n)), 35_000, "Publish reply")
    timings.publish_from_phone_ms = Date.now() - tPub
    await sleep(900)
    nodes = await snap("10-after-phone-publish")
  }

  // =========================================================================
  // LINE 18: Portrait card draft across kill + sent portrait & wide banner + non-image file chip
  // =========================================================================
  const attachedCard = await attachDownloadFile(nodes, "card.png")
  note("attached_card_draft", attachedCard)
  nodes = await dumpUI()
  const mi = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
  if (mi) {
    await tapNode(mi, "Composer")
    await sleep(300)
    await typeText("Check portrait card before print")
    await sleep(400)
    await back()
    await sleep(400)
  }
  nodes = await snap("03-portrait-draft-before-kill")

  await adb("shell", "am", "force-stop", APP)
  await sleep(800)
  const tRelaunch = Date.now()
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /Bookshop Lead/i.test(txt(n)), 40_000, "Home after force-stop")
  timings.relaunch_ms = Date.now() - tRelaunch
  await sleep(900)
  nodes = await snap("04-home-after-force-stop")
  const leadRow2 = findNode(nodes, (n) => /Bookshop Lead/i.test(txt(n)) && n.bounds[1] > 200)
  await tapNode(leadRow2, "Reopen Bookshop Lead after kill")
  await sleep(1200)
  nodes = await snap("05-portrait-draft-after-kill")
  note("draft_text_survived", nodes.some((n) => /Check portrait card/i.test(txt(n))))

  let sendBtn = findNode(nodes, (n) => n.rid === "send-or-stop")
  if (sendBtn && sendBtn.enabled) {
    const tSend = Date.now()
    await tapNode(sendBtn, "Send portrait card")
    await waitFor((n) => /Checked the attached print artwork/i.test(txt(n)), 30_000, "Portrait reply")
    timings.send_portrait_ms = Date.now() - tSend
    await sleep(800)
    nodes = await snap("06-portrait-sent-replied")
  }

  const attachedBanner = await attachDownloadFile(nodes, "banner.png")
  note("attached_banner", attachedBanner)
  nodes = await dumpUI()
  const mi2 = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
  if (mi2) {
    await tapNode(mi2, "Composer banner")
    await sleep(300)
    await typeText("Check wide banner")
    await sleep(400)
    await back()
    await sleep(400)
  }
  nodes = await snap("07-wide-banner-attached")
  sendBtn = findNode(nodes, (n) => n.rid === "send-or-stop")
  if (sendBtn && sendBtn.enabled) {
    await tapNode(sendBtn, "Send wide banner")
    await sleep(3500)
    nodes = await snap("08-wide-banner-sent")
  }

  // Check local-only project (notes-local) hides publish button!
  nodes = await navUp(nodes)
  const localRow = findNode(nodes, (n) => /Local Notes/i.test(txt(n)) && n.bounds[1] > 200)
  if (localRow) {
    await tapNode(localRow, "Open Local Notes")
    await sleep(1000)
    nodes = await snap("11-local-only-chat")
    note("local_only_publish_btn_visible", Boolean(findNode(nodes, (n) => /Commit, push and open a pull request/i.test(txt(n)))))
    nodes = await navUp(nodes)
  }

  // =========================================================================
  // LINE 24: Automations on phone (+ #2089 F225/F226 verification!)
  // =========================================================================
  nodes = await tapTab(nodes, "Automation")
  await sleep(900)
  nodes = await snap("12-automation-list")
  note("automation_has_create_btn", Boolean(findNode(nodes, (n) => /\bnew\b|\bcreate\b|\badd\b|\+/i.test(txt(n)))))

  // Open recurring "Monday stock check" -> test Pause & Resume
  const monRow = findNode(nodes, (n) => /Monday stock check/i.test(txt(n)))
  if (monRow) {
    await tapNode(monRow, "Monday stock check")
    await sleep(900)
    nodes = await snap("13-automation-monday-detail")
    const pauseBtn = findNode(nodes, (n) => hasExact(n, /^Pause$/i))
    if (pauseBtn) {
      await tapNode(pauseBtn, "Pause Monday stock check")
      await sleep(1100)
      nodes = await snap("13b-automation-monday-paused")
      const resumeBtn = findNode(nodes, (n) => hasExact(n, /^Resume$/i))
      if (resumeBtn) {
        await tapNode(resumeBtn, "Resume Monday stock check")
        await sleep(1100)
        nodes = await snap("13c-automation-monday-resumed")
      }
    }
    nodes = await navUp(nodes)
  }

  // Wait briefly if needed so "Pack ready check" (1 minute) finishes, and archive Stock Clerk for #2089 F225!
  say("Archiving Stock Clerk to test #2089 F225 on phone...")
  const archRes = await vcmd(["archive", clerkId])
  note("archived_clerk", { ok: archRes.ok, out: archRes.out.slice(0, 160) })
  await sleep(1500)
  nodes = await snap("14-automation-after-archive")

  // Open "Stock helper check" targeting archived Stock Clerk -> verify #2089 F225 (no raw ses_..., Remove works!)
  const helperAuto = findNode(nodes, (n) => /Stock helper check/i.test(txt(n)))
  if (helperAuto) {
    await tapNode(helperAuto, "Stock helper check")
    await sleep(900)
    nodes = await snap("15-automation-archived-detail")
    note("archived_auto_leaks_ses_id", nodes.some((n) => /ses_[0-9A-Za-z]{10,}/.test(txt(n))))
    const removeBtn = findNode(nodes, (n) => hasExact(n, /^Remove$/i))
    note("archived_auto_has_remove", Boolean(removeBtn))
    if (removeBtn) {
      await tapNode(removeBtn, "Remove archived automation")
      await sleep(900)
      nodes = await snap("15b-automation-remove-dialog")
      const confirmRm = findAny(nodes, (n) => /^REMOVE$/i.test(n.text.trim()) && n.clickable)
      if (confirmRm) {
        await tapNode(confirmRm, "Confirm REMOVE")
        await sleep(1200)
        nodes = await snap("15c-automation-after-remove")
      }
    } else {
      nodes = await navUp(nodes)
    }
  }

  // Check finished "Pack ready check"
  const waitDone = await waitFor((n) => /Pack ready check/i.test(txt(n)), 10_000, "Pack ready check row")
  if (waitDone.ok) {
    await tapNode(waitDone.node, "Pack ready check")
    await sleep(900)
    nodes = await snap("16-automation-finished-detail")
    nodes = await navUp(nodes)
  }
} finally {
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1500)
  try { rec.kill() } catch {}
  await adb("pull", "/sdcard/phone-r39.mp4", path.join(OUT, "phone-r39.mp4"))
  fs.writeFileSync(path.join(OUT, "phone-timings.json"), JSON.stringify(timings, null, 2) + "\n")
  fs.writeFileSync(path.join(OUT, "phone-notes.json"), JSON.stringify(notes, null, 2) + "\n")
  fs.writeFileSync(
    path.join(OUT, "phone-ui-texts.txt"),
    uiLog
      .map((s) => `=== ${s.name} ===\n` + s.items.map((i) => `${i.rid ? `[${i.rid}] ` : ""}${i.text || ""}${i.desc ? ` (desc: ${i.desc})` : ""}${i.enabled === false ? " [disabled]" : ""}`).join("\n"))
      .join("\n\n") + "\n",
  )
  say("Android Round 39 finished.", JSON.stringify(timings))
}
