// Round 35 Pass 4: Answer both forms (Pantry from Projects->bakery->Answer, Menu from Attention with 35s offline test + offline tap + online answer w/ custom note -> verify F174 zero-attention home), plus post-relaunch photo reload wait (1s vs 10s).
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

const typeText = async (s) => adb("shell", "input", "text", s.replaceAll(" ", "%s"))
const back = async () => {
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
const waitAndroidNetUp = async (timeoutMs = 30_000) => {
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
  if (!tab) return nodes
  await tapNode(tab, `${tabName} tab`)
  await sleep(850)
  return await dumpUI()
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()
await adb("push", path.join(PHOTOS, "chalkboard-wide.png"), "/sdcard/Download/chalkboard-wide.png")
await adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", "file:///sdcard/Download/chalkboard-wide.png")
await sleep(1500)

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-p4.mp4"], {
  stdio: "ignore",
})

try {
  // 1. Pair
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, "Connect screen")
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  let nodes = await dumpUI()
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  await waitFor((n) => /pickup cutoff|oat milk|Vibest\/bakery/i.test(txt(n)), 45_000, "Agents home")
  await sleep(900)

  // 2. Projects -> bakery -> Pantry -> tap amber "Answer" bar -> tap "Order 12 cartons"!
  nodes = await tapTab(await dumpUI(), "Projects")
  const bakeryRow = findNode(nodes, (n) => /\bbakery\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  await tapNode(bakeryRow, "bakery")
  await sleep(800)
  nodes = await dumpUI()
  const pantryRow = findNode(nodes, (n) => n.rid === "agent-Pantry" || hasExact(n, /^Pantry$/i))
  await tapNode(pantryRow, "Pantry")
  await sleep(800)
  nodes = await dumpUI()
  const answerBar = findNode(nodes, (n) => hasExact(n, /^Answer$/i) || /oat milk/i.test(txt(n)) && n.bounds[1] > 1700)
  if (answerBar) {
    await tapNode(answerBar, "Tap Answer on Pantry chat bar")
    await sleep(900)
    nodes = await snap("01-pantry-answer-form")
    const order12 = findNode(nodes, (n) => hasExact(n, /^Order 12 cartons$/i))
    if (order12) {
      const tP = Date.now()
      await tapNode(order12, "Order 12 cartons")
      await waitUntilGone((n) => hasExact(n, /^Order 12 cartons$/i), 20_000, "Pantry form closed")
      timings.answer_pantry_ms = Date.now() - tP
      await sleep(1500)
      nodes = await snap("02-pantry-after-answer")
    }
  }
  nodes = await navUp(await dumpUI())
  nodes = await navUp(nodes)

  // 3. Attention tab -> tap Menu's question (ask-att_...) -> REAL Answer screen!
  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("03-attention-one-left")
  const menuAsk = findNode(nodes, (n) => /^ask-/.test(n.rid))
  if (menuAsk) {
    await tapNode(menuAsk, "Open Menu Answer form from Attention tab")
    await sleep(900)
    nodes = await snap("04-menu-answer-online")

    // Test 35s OFFLINE directly on the REAL Answer form screen!
    say("=== 35s OFFLINE ON REAL ANSWER FORM SCREEN ===")
    await setNetwork(false)
    await sleep(35_000)
    nodes = await snap("05-menu-answer-offline-35s")
    const btn15Off = findNode(nodes, (n) => hasExact(n, /^15:00$/i))
    note("answer_form_shows_offline_banner_35s", nodes.some((n) => /no internet|offline|last seen|does not answer|connecting/i.test(txt(n))))
    note("answer_form_1500_enabled_offline_35s", btn15Off?.enabled ?? null)
    if (btn15Off) {
      await tapNode(btn15Off, "Tap 15:00 on Answer form while offline")
      await sleep(3000)
      nodes = await snap("06-menu-answer-tapped-offline")
    }

    // Reconnect and answer properly with custom note!
    say("=== RECONNECT ON ANSWER FORM ===")
    await setNetwork(true)
    await waitAndroidNetUp(30_000)
    await sleep(5000)
    nodes = await snap("07-menu-answer-reconnected")

    const noteField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
    if (noteField) {
      await tapNode(noteField, "Notes for Menu")
      await sleep(400)
      await typeText("Mention Gate 4")
      await sleep(500)
      await back()
      await sleep(400)
    }
    nodes = await dumpUI()
    const btn15 = findNode(nodes, (n) => hasExact(n, /^15:00$/i))
    if (btn15) {
      const tM = Date.now()
      await tapNode(btn15, "Tap 15:00 online")
      await waitUntilGone((n) => hasExact(n, /^15:00$/i), 20_000, "Menu form closed")
      timings.answer_menu_ms = Date.now() - tM
      await sleep(2000)
      nodes = await snap("08-attention-empty")
    }
  }

  // 4. Agents tab with 0 Attention items (verify F174 fix!)
  nodes = await tapTab(await dumpUI(), "Agents")
  await sleep(1800)
  nodes = await snap("09-agents-home-zero-attention")

  // 5. Open Vibest/bakery -> check if Menu's report arrived or is held -> send chalkboard photo -> force-stop -> check photo reload at +1s AND +10s!
  const leadRow = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))
  if (leadRow) {
    await tapNode(leadRow, "Open Vibest/bakery")
    await sleep(1000)
    nodes = await snap("10-lead-after-menu-report")

    // Attach & send chalkboard-wide.png
    const addBtn = findNode(nodes, (n) => n.rid === "add-files")
    if (addBtn) {
      await tapNode(addBtn, "Attach (+)")
      await sleep(600)
      nodes = await dumpUI()
      const filesBtn = findNode(nodes, (n) => /choose files/i.test(txt(n)))
      if (filesBtn) {
        await tapNode(filesBtn, "Choose files")
        await sleep(1800)
        nodes = await dumpUI()
        const fNode = findAny(nodes, (n) => n.text.includes("chalkboard-wide.png") || n.desc.includes("chalkboard-wide.png"))
        if (fNode) {
          await tapNode(fNode, "Select chalkboard-wide.png")
          await sleep(1200)
        }
      }
      nodes = await dumpUI()
      const mi = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
      if (mi) {
        await tapNode(mi, "Composer")
        await sleep(300)
        await typeText("Check chalkboard photo and add Gate 4 to menu.md")
        await sleep(400)
        await back()
        await sleep(400)
      }
      nodes = await dumpUI()
      const sendBtn = findNode(nodes, (n) => n.rid === "send-or-stop")
      if (sendBtn && sendBtn.enabled) {
        await tapNode(sendBtn, "Send chalkboard")
        await waitFor((n) => /I saw the photo/i.test(txt(n)), 30_000, "Chalkboard reply")
        await sleep(800)
        await snap("11-photo-sent-before-force-stop")

        // Force-stop & cold relaunch -> check if sent photos reload at +1s AND +10s!
        await adb("shell", "am", "force-stop", APP)
        await sleep(1000)
        await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
        await waitFor((n) => /Vibest\/bakery/i.test(txt(n)), 45_000, "Home after force-stop")
        await sleep(900)
        nodes = await dumpUI()
        const lr2 = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))
        if (lr2) {
          await tapNode(lr2, "Reopen Vibest/bakery after force-stop")
          await sleep(1000)
          await snap("12a-relaunch-chat-1s")
          await sleep(9000)
          await snap("12b-relaunch-chat-10s")
        }
      }
    }
  }
} finally {
  await setNetwork(true).catch(() => {})
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1500)
  try { rec.kill() } catch {}
  await adb("pull", "/sdcard/phone-p4.mp4", path.join(OUT, "phone-p4.mp4"))
  fs.writeFileSync(path.join(OUT, "phone-timings.json"), JSON.stringify(timings, null, 2) + "\n")
  fs.writeFileSync(path.join(OUT, "phone-notes.json"), JSON.stringify(notes, null, 2) + "\n")
  fs.writeFileSync(
    path.join(OUT, "phone-ui-texts.txt"),
    uiLog
      .map((s) => `=== ${s.name} ===\n` + s.items.map((i) => `${i.rid ? `[${i.rid}] ` : ""}${i.text || ""}${i.desc ? ` (desc: ${i.desc})` : ""}${i.enabled === false ? " [disabled]" : ""}`).join("\n"))
      .join("\n\n") + "\n",
  )
  say("Android Round 35 Pass 4 finished.", JSON.stringify(timings))
}
