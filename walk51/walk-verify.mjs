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

  say(`tap ${label || node.text || node.desc || node.rid} at ${x},${y} bounds=${JSON.stringify(node.bounds)}`)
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
  say(`TIMEOUT waiting for ${label} gone after ${timeoutMs}ms`)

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

  if (!tab) throw new Error(`Missing tab: ${tabName}`)
  await tapNode(tab, `${tabName} tab`)
  await sleep(800)

  return await dumpUI()
}

const returnToTabs = async () => {
  for (let i = 0; i < 5; i++) {
    const nodes = await dumpUI()

    if (findNode(nodes, (n) => /^Agents(,|$)/i.test(n.desc.trim()) && n.bounds[1] > 2050)) return nodes
    await back()
  }

  return await dumpUI()
}

const bottomBarNodes = (nodes) =>
  nodes
    .filter((n) => n.pkg === APP && n.bounds && n.bounds[1] > 2050 && (n.text || n.desc))
    .map((n) => ({ text: n.text, desc: n.desc, bounds: n.bounds }))

const findOrScroll = async (pred, label) => {
  for (let i = 0; i < 4; i++) {
    const nodes = await dumpUI()
    const hit = findNode(nodes, pred)

    if (hit) return { hit, nodes }
    await adb("shell", "input", "swipe", "540", "1650", "540", "700", "250")
    await sleep(500)
  }
  throw new Error(`Could not find ${label}`)
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)
await adb("logcat", "-c")

try {
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, "Connect screen")
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  const cf = await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")

  await tapNode(cf.hit, "Connect confirm")
  await waitFor((n) => /brake clinic|inner tubes|Weekend Bench/i.test(txt(n)), 45_000, "Paired Agents home")
  await waitFor((n) => /Tire Check/i.test(txt(n)), 20_000, "Tire Check loaded on Home")
  await sleep(900)

  let nodes = await snap("01-home-online")

  note("online_home_bottom_bar", bottomBarNodes(nodes))

  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("02-attention-online")

  nodes = await tapTab(nodes, "Projects")
  nodes = await snap("03-projects-online")

  const wsOnline = findNode(nodes, (n) => /\bworkshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  const ridesOnline = findNode(nodes, (n) => /\brides\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)

  note("projects_online_order", { workshopY: wsOnline?.bounds[1], ridesY: ridesOnline?.bounds[1] })
  await tapNode(wsOnline, "Open workshop online")
  await waitFor((n) => /Rack Audit/i.test(txt(n)), 20_000, "workshop Earlier loaded")
  await sleep(600)
  nodes = await snap("04-project-workshop-online")

  const tDrop = Date.now()

  await setNetwork(false)
  await waitFor((n) => /no internet|offline|cannot be reached|last seen/i.test(txt(n)), 25_000, "Offline on workshop")
  timings.offline_detect_ms = Date.now() - tDrop
  await sleep(600)
  nodes = await snap("05-project-workshop-offline")

  const offNeedYou = findNode(nodes, (n) => /Check spare floor pump/i.test(txt(n)))
  const offTire = findNode(nodes, (n) => n.rid === "agent-Tire Check" || /^Tire Check$/i.test(n.text.trim()))
  const offEarlier = findNode(nodes, (n) => /^Earlier$/i.test(txt(n)))
  const offRack = findNode(nodes, (n) => n.rid === "agent-Rack Audit" || /^Rack Audit$/i.test(n.text.trim()))

  note("f282_project_offline", {
    looseAskY: offNeedYou?.bounds[1] ?? null,
    tireY: offTire?.bounds[1] ?? null,
    earlierY: offEarlier?.bounds[1] ?? null,
    rackY: offRack?.bounds[1] ?? null,
  })
  assert(Boolean(offNeedYou), "F282: Project offline must keep Needs you unasked question")
  assert(Boolean(offTire && offEarlier && offTire.bounds[1] < offEarlier.bounds[1]), "F282: Tire Check above Earlier")
  assert(Boolean(offRack && offEarlier && offEarlier.bounds[1] < offRack.bounds[1]), "F282: Rack Audit under Earlier")

  await back()
  await waitFor((n) => /\brides\b/i.test(txt(n)), 15_000, "Back on Projects offline")
  await sleep(500)
  nodes = await snap("06-projects-offline")

  const wsOff = findNode(nodes, (n) => /\bworkshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  const ridesOff = findNode(nodes, (n) => /\brides\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  const fourAgentsOff = findNode(nodes, (n) => /4 agents/i.test(txt(n)))
  const threeNeedOff = findNode(nodes, (n) => /3 need you/i.test(txt(n)))

  note("f282_projects_offline", {
    workshopY: wsOff?.bounds[1] ?? null,
    ridesY: ridesOff?.bounds[1] ?? null,
    fourAgents: Boolean(fourAgentsOff),
    threeNeedYou: Boolean(threeNeedOff),
    bottomBar: bottomBarNodes(nodes),
  })
  assert(Boolean(wsOff && ridesOff && wsOff.bounds[1] < ridesOff.bounds[1]), "F282: workshop stays above rides offline")
  assert(Boolean(fourAgentsOff), "F282: workshop keeps 4 agents offline")
  assert(Boolean(threeNeedOff), "F282: workshop keeps 3 need you offline")

  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("07-attention-offline")
  note("f282_attention_offline_bottom_bar", bottomBarNodes(nodes))
  assert(
    !findNode(nodes, (n) => /Nothing needs you/i.test(txt(n))),
    "F282: Attention offline must not say Nothing needs you",
  )
  assert(Boolean(findNode(nodes, (n) => /Order 20 inner tubes/i.test(txt(n)))), "F282: Attention offline keeps asks")

  nodes = await tapTab(nodes, "Agents")
  await sleep(500)
  nodes = await snap("08-home-offline")

  const homeParts = findNode(
    nodes,
    (n) => (n.rid === "agent-Parts" || /^Parts$/i.test(n.text.trim())) && n.bounds[1] > 200 && n.bounds[1] < 2050,
  )
  const homeFD = findNode(
    nodes,
    (n) =>
      (n.rid === "agent-Front Desk" || /^Front Desk$/i.test(n.text.trim())) && n.bounds[1] > 200 && n.bounds[1] < 2050,
  )
  const homeWS = findNode(
    nodes,
    (n) => /Check spare floor pump/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2050,
  )
  const homeTire = findNode(
    nodes,
    (n) =>
      (n.rid === "agent-Tire Check" || /^Tire Check$/i.test(n.text.trim())) && n.bounds[1] > 200 && n.bounds[1] < 2050,
  )
  const homeLead = findNode(
    nodes,
    (n) =>
      (n.rid === "agent-Weekend Bench" || /^Weekend Bench$/i.test(n.text.trim())) &&
      n.bounds[1] > 200 &&
      n.bounds[1] < 2050,
  )
  const offBadge = bottomBarNodes(nodes)

  note("f282_home_offline", {
    partsY: homeParts?.bounds[1] ?? null,
    frontDeskY: homeFD?.bounds[1] ?? null,
    workshopAskY: homeWS?.bounds[1] ?? null,
    tireY: homeTire?.bounds[1] ?? null,
    leadY: homeLead?.bounds[1] ?? null,
    bottomBar: offBadge,
  })
  assert(
    Boolean(homeParts && homeFD && homeWS && homeTire && homeLead),
    "F282: all 5 rows stay visible on offline Home",
  )
  assert(
    homeWS.bounds[1] < homeTire.bounds[1] && homeWS.bounds[1] < homeLead.bounds[1],
    "F282: questions come before finished unread on offline Home",
  )
  assert(
    offBadge.some((n) => /3/.test(`${n.text} ${n.desc}`)),
    "F282: Attention badge stays 3 offline",
  )

  await tapNode(homeLead, "Open Weekend Bench while offline (F283)")
  await waitFor((n) => /Couldn't load this chat/i.test(txt(n)), 15_000, "Offline chat failed state")
  await sleep(1300)
  nodes = await snap("09-chat-offline-unread")
  note("f283_offline_header_done", Boolean(findNode(nodes, (n) => /\bDone\b/i.test(txt(n)) && n.bounds[1] < 350)))

  await setNetwork(true)
  timings.android_net_up_ms = await waitAndroidNetUp(25_000)
  await waitFor((n) => /Front Desk updated clinic\.md/i.test(txt(n)), 30_000, "Weekend Bench loaded after reconnect")
  await waitFor((n) => /\bIdle\b/i.test(txt(n)) && n.bounds[1] < 350, 10_000, "Header switched to Idle after markSeen")
  await sleep(500)
  nodes = await snap("10-chat-reconnected-read")

  const headerIdle = findNode(nodes, (n) => /\bIdle\b/i.test(txt(n)) && n.bounds[1] < 350)
  const headerDone = findNode(nodes, (n) => /\bDone\b/i.test(txt(n)) && n.bounds[1] < 350)

  note("f283_reconnected_header", { idle: Boolean(headerIdle), done: Boolean(headerDone) })
  assert(Boolean(headerIdle) && !headerDone, "F283: chat opened offline must be marked read (Idle) once reconnected")

  nodes = await returnToTabs()
  nodes = await tapTab(nodes, "Agents")
  await sleep(600)
  nodes = await snap("11-home-after-chat-read")

  const finSection = findNode(nodes, (n) => /^Finished$/i.test(txt(n)))
  const earlierSection = findNode(nodes, (n) => /^Earlier$/i.test(txt(n)))
  const leadAfterRead = findNode(
    nodes,
    (n) =>
      (n.rid === "agent-Weekend Bench" || /^Weekend Bench$/i.test(n.text.trim())) &&
      n.bounds[1] > 200 &&
      n.bounds[1] < 2050,
  )

  note("f283_home_after_read", {
    finishedY: finSection?.bounds[1] ?? null,
    earlierY: earlierSection?.bounds[1] ?? null,
    leadY: leadAfterRead?.bounds[1] ?? null,
  })
  assert(
    Boolean(earlierSection && leadAfterRead && earlierSection.bounds[1] < leadAfterRead.bounds[1]),
    "F283: Weekend Bench moved under Earlier on Home after being read on reconnect",
  )

  const leadForCheckin = await findOrScroll(
    (n) =>
      (n.rid === "agent-Weekend Bench" || /^Weekend Bench$/i.test(n.text.trim())) &&
      n.bounds[1] > 200 &&
      n.bounds[1] < 2050,
    "Weekend Bench for check-in",
  )

  await tapNode(leadForCheckin.hit, "Open Weekend Bench for check-in")
  const msgFieldWait = await waitFor(
    (n) => n.rid === "message" || n.cls === "android.widget.EditText",
    15_000,
    "Message field",
  )

  await tapNode(msgFieldWait.hit, "Message field")
  await sleep(300)
  await typeText("Checking in from the train")
  await sleep(400)
  nodes = await dumpUI()
  const sendBtn = findNode(nodes, (n) => n.rid === "send" || /^Send$/i.test(txt(n)))

  await tapNode(sendBtn, "Send check-in")
  await waitFor((n) => /Standing by on Weekend Bench/i.test(txt(n)), 25_000, "Check-in reply")
  await sleep(500)

  nodes = await returnToTabs()
  nodes = await tapTab(nodes, "Attention")
  const fdAsk = await waitFor((n) => /brake clinic cutoff/i.test(txt(n)), 15_000, "Front Desk ask")

  await tapNode(fdAsk.hit, "Open Front Desk ask")
  const btn14Wait = await waitFor((n) => /^14:00$/i.test(txt(n)), 15_000, "14:00 button")

  await tapNode(btn14Wait.hit, "Answer 14:00")
  await waitUntilGone((n) => /^14:00$/i.test(txt(n)), 20_000, "Front Desk ask closed")
  await sleep(2500)

  nodes = await returnToTabs()
  nodes = await tapTab(nodes, "Agents")
  const leadWait = await findOrScroll(
    (n) =>
      (n.rid === "agent-Weekend Bench" || /^Weekend Bench$/i.test(n.text.trim())) &&
      n.bounds[1] > 200 &&
      n.bounds[1] < 2050,
    "Weekend Bench for waiting pill",
  )

  await tapNode(leadWait.hit, "Open Weekend Bench for waiting pill")
  const pillWait = await waitFor(
    (n) => /message waiting|messages waiting/i.test(txt(n)),
    20_000,
    "Waiting message pill",
  )

  await sleep(500)
  await snap("12a-lead-with-waiting-pill")
  await tapNode(pillWait.hit, "Open waiting popover")
  await sleep(700)
  nodes = await snap("12b-waiting-popover-open")

  const popoverNode = findNode(nodes, (n) => n.rid === "waiting-popover" || /^Waiting messages$/i.test(n.desc.trim()))
  const sendNowBtn = findNode(
    nodes,
    (n) => /^Send the waiting message now$/i.test(n.desc.trim()) || /^Send now$/i.test(txt(n)),
  )

  const popBounds = popoverNode?.bounds ?? null
  const btnBounds = sendNowBtn?.bounds ?? null

  note("f284_accessibility_bounds", {
    waiting_popover_bounds: popBounds,
    waiting_popover_height: popBounds ? popBounds[3] - popBounds[1] : null,
    send_now_bounds: btnBounds,
    send_now_width: btnBounds ? btnBounds[2] - btnBounds[0] : null,
    send_now_height: btnBounds ? btnBounds[3] - btnBounds[1] : null,
  })

  assert(
    Boolean(popBounds && popBounds[3] > popBounds[1] + 50),
    `F284: waiting-popover must have positive height, got ${JSON.stringify(popBounds)}`,
  )
  assert(
    Boolean(btnBounds && btnBounds[2] > btnBounds[0] && btnBounds[3] > btnBounds[1]),
    `F284: Send now must have valid non-inverted bounds, got ${JSON.stringify(btnBounds)}`,
  )
  assert(
    btnBounds[0] >= popBounds[0] &&
      btnBounds[2] <= popBounds[2] &&
      btnBounds[1] >= popBounds[1] &&
      btnBounds[3] <= popBounds[3],
    `F284: Send now ${JSON.stringify(btnBounds)} must lie inside waiting-popover ${JSON.stringify(popBounds)}`,
  )

  const tSendNow = Date.now()

  await tapNode(sendNowBtn, "Send now via accessibility bounds")
  const delivered = await waitFor(
    (n) => /Got Front Desk/i.test(txt(n)),
    15_000,
    "Weekend Bench replied after accessibility tap on Send now",
  )

  timings.send_now_a11y_ms = Date.now() - tSendNow
  await sleep(500)
  nodes = await snap("12c-waiting-after-send-now")

  const stillOpen = nodes.some((n) => n.rid === "waiting-popover")

  note("f284_accessibility_tap_result", {
    delivered: Boolean(delivered.hit),
    popover_closed: !stillOpen,
    ms: timings.send_now_a11y_ms,
  })
  assert(Boolean(delivered.hit), "F284: tapping Send now by accessibility bounds must deliver the waiting message")
  assert(!stillOpen, "F284: waiting popover should close after Send now delivers")
} finally {
  await setNetwork(true)
  const lc = await adb("logcat", "-d", "-s", "ReactNativeJS:E", "AndroidRuntime:E", "VibestIroh:E")

  fs.writeFileSync(path.join(OUT, "logcat-errors.txt"), lc.stdout)
  fs.writeFileSync(path.join(OUT, "ui-log.json"), JSON.stringify(uiLog, null, 2))
  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2))
  fs.writeFileSync(path.join(OUT, "notes.json"), JSON.stringify(notes, null, 2))
}
