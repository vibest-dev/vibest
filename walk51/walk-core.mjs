// Round 51 Job 1 (walk-core): undisturbed cold launch, QR pair, read Home/Attention/Projects/Chat (steps, Model+Effort sheet),
// answer Parts from project, instant offline detection on Answer + reconnect + answer Front Desk with note -> waiting colleague pill (Send now!),
// I-2 -> Start an agent (keyboard up + Model/Role sheets) -> Local Fast writes sealant.md & links, I-1 offline check -> Move to In review.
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

const returnToTabs = async () => {
  for (let i = 0; i < 6; i++) {
    const nodes = await dumpUI()
    if (findNode(nodes, (n) => /^Agents(,|$)/i.test(n.desc.trim()) && n.bounds[1] > 2050)) return nodes
    const backdrop = findNode(nodes, (n) => n.rid === "waiting-backdrop")
    if (backdrop) {
      await adb("shell", "input", "tap", "540", "400")
      await sleep(500)
      continue
    }
    await back()
  }
  return await dumpUI()
}

const leaveToProject = async () => {
  for (let i = 0; i < 4; i++) {
    const nodes = await dumpUI()
    if (findNode(nodes, (n) => /^Issues$/i.test(txt(n)) && n.bounds[1] > 250 && n.bounds[1] < 900)) return nodes
    await back()
  }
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

// 1. Undisturbed cold launch measurement (no uiautomator during launch per android-walks.md)
const recLaunch = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "30", "/sdcard/launch.mp4"], { stdio: "ignore" })
await sleep(500)
const tCold = Date.now()
const amStart = await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
timings.cold_launch_wall_ms = Date.now() - tCold
const tt = /TotalTime:\s*(\d+)/.exec(amStart.out)
if (tt) timings.cold_launch_total_ms = Number(tt[1])
await sleep(5000)
await stopRecord(recLaunch, "/sdcard/launch.mp4", path.join(OUT, "phone-launch.mp4"))

let rec1 = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/core-1.mp4"], { stdio: "ignore" })
let rec2 = null

try {
  let nodes = await snap("01-connect")

  // 2. Pair via decoded ANSI QR deep link
  const tLink = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  const cf = await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  timings.connect_confirm_ms = Date.now() - tLink
  nodes = await snap("02-connect-confirm")

  const tPair = Date.now()
  await tapNode(cf.hit, "Connect confirm")
  await sleep(350)
  // Check F97 flash right after tapping Connect
  await sh("sh", ["-c", `adb exec-out screencap -p > '${path.join(PICS, "02b-after-connect-350ms.png")}'`])
  const homeWait = await waitFor((n) => /brake clinic|inner tubes|Weekend Bench/i.test(txt(n)), 45_000, "Paired Agents home")
  timings.pair_to_home_ms = Date.now() - tPair
  await sleep(900)
  nodes = await snap("03-home-agents")
  note("home_shows_stopped_unread_tire_check", nodes.some((n) => /Tire Check/i.test(txt(n))))

  // 3. Attention tab: verify order vs Home & unasked item header title (#2160)
  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("04-attention-list")

  const unasked = findNode(nodes, (n) => /floor pump gauge/i.test(txt(n)))
  if (unasked) {
    await tapNode(unasked, "Unasked Attention item")
    await sleep(900)
    nodes = await snap("04b-attention-unasked")
    note("unasked_header_texts", nodes.filter((n) => n.pkg === APP && n.bounds && n.bounds[1] < 260 && (n.text || n.desc)).map(txt))
    await back()
    nodes = await dumpUI()
  }

  // 4. Projects list & Projects -> workshop (#2160 counts & section, #2150 badges)
  nodes = await tapTab(nodes, "Projects")
  nodes = await snap("05-projects-list")

  const wsRow = findNode(nodes, (n) => /\bworkshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  await tapNode(wsRow, "workshop project")
  await sleep(900)
  nodes = await snap("06-project-workshop")

  // 5. Open Weekend Bench -> expand steps (unquoted --title Parts F217), open Model+Effort sheet (#2107), send check-in message (starts 5-min quiet window for colleague waiting test!)
  const leadRow = findNode(nodes, (n) => /Weekend Bench/i.test(txt(n)))
  if (leadRow) {
    await tapNode(leadRow, "Weekend Bench")
    await waitFor((n) => n.rid === "message" || /bench board/i.test(txt(n)), 20_000, "Lead chat")
    await sleep(900)
    nodes = await snap("07-lead-chat")

    // Expand steps to verify F217 (unquoted --title Parts)
    const stepsBtn = findNode(nodes, (n) => /step/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 1900)
    if (stepsBtn) {
      await tapNode(stepsBtn, "Expand steps")
      await sleep(700)
      nodes = await snap("07b-lead-steps-expanded")
      await tapNode(stepsBtn, "Collapse steps")
      await sleep(500)
    }

    // Check Chat Model + Effort sheet (#2107 clearing nav pill)
    nodes = await dumpUI()
    const modelPill = findNode(nodes, (n) => /\bLocal\b/i.test(txt(n)) && n.bounds[1] > 1800)
    if (modelPill) {
      await tapNode(modelPill, "Chat Model pill")
      await sleep(800)
      nodes = await snap("07c-chat-model-sheet")
      await back()
      nodes = await dumpUI()
    }

    // Send a short message to Weekend Bench so human quiet window (I-772) holds Front Desk's upcoming report!
    const msgField = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (msgField) {
      await tapNode(msgField, "Message field")
      await sleep(300)
      await typeText("Checking in from the train")
      await sleep(400)
      nodes = await dumpUI()
      const sendBtn = findNode(nodes, (n) => n.rid === "send" || /^Send$/i.test(txt(n)))
      if (sendBtn) {
        const tSend = Date.now()
        await tapNode(sendBtn, "Send check-in")
        await waitFor((n) => /Standing by on Weekend Bench/i.test(txt(n)), 25_000, "Check-in reply")
        timings.lead_checkin_ms = Date.now() - tSend
        await sleep(600)
        nodes = await snap("07d-lead-checkin-replied")
      }
    }
    nodes = await leaveToProject()
  }

  // 6. Answer Parts from Projects -> workshop (with custom note!)
  const partsRow = findNode(nodes, (n) => /\bParts\b/.test(txt(n)) && n.bounds[1] > 400 && n.bounds[1] < 2000)
  if (partsRow) {
    await tapNode(partsRow, "Open Parts from workshop project")
    await sleep(900)
    nodes = await dumpUI()
    const ansBar = findNode(nodes, (n) => /^Answer$/i.test(txt(n)) || /Order 20 inner tubes/i.test(txt(n)) && n.bounds[1] > 1600)
    if (ansBar) {
      await tapNode(ansBar, "Answer bar on Parts chat")
      await sleep(900)
      nodes = await dumpUI()
    }
    const noteField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
    if (noteField) {
      await tapNode(noteField, "Notes for Parts")
      await sleep(400)
      await typeText("Deliver by 08:30")
      await sleep(400)
      await back()
      await sleep(400)
    }
    nodes = await snap("08-parts-answer-form")
    const btn20 = findNode(nodes, (n) => /Order 20 tubes/i.test(txt(n)))
    if (btn20) {
      const tP = Date.now()
      await tapNode(btn20, "Order 20 tubes")
      await waitUntilGone((n) => /Order 20 tubes/i.test(txt(n)), 20_000, "Parts form closed")
      timings.answer_parts_ms = Date.now() - tP
      await sleep(1400)
      nodes = await snap("08b-after-answer-parts")
    }
  }

  // Switch recording segment
  await stopRecord(rec1, "/sdcard/core-1.mp4", path.join(OUT, "phone-core-1.mp4"))
  rec1 = null
  rec2 = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/core-2.mp4"], { stdio: "ignore" })

  // 7. Go to Attention -> open Front Desk (I-1) -> TEST INSTANT SIGNAL LOSS (F216 #2074!) -> reconnect -> answer with custom note!
  nodes = await returnToTabs()
  nodes = await tapTab(nodes, "Attention")
  const fdRow = findNode(nodes, (n) => /brake clinic cutoff/i.test(txt(n)))
  if (fdRow) {
    await tapNode(fdRow, "Front Desk question on I-1")
    await sleep(900)
    nodes = await snap("09-frontdesk-answer-online")

    // DROP NETWORK & measure exact detection speed (F216 #2074!)
    const tDrop = Date.now()
    await setNetwork(false)
    const offWait = await waitFor(
      (n) => /no internet|offline|cannot be reached|connecting|last seen/i.test(txt(n)),
      25_000,
      "Offline banner on Answer",
    )
    timings.offline_detect_answer_ms = Date.now() - tDrop
    note("offline_banner_text_at_detect", offWait.hit ? txt(offWait.hit) : null)
    nodes = await snap("09b-frontdesk-answer-offline")
    const btn14Off = findNode(nodes, (n) => /^14:00$/i.test(txt(n)))
    note("answer_1400_enabled_offline", btn14Off?.enabled ?? null)

    // Restore network and measure reconnect
    const tUp = Date.now()
    await setNetwork(true)
    timings.android_net_up_answer_ms = await waitAndroidNetUp(25_000)
    const reWait = await waitUntilGone(
      (n) => /no internet|offline|cannot be reached|connecting|last seen/i.test(txt(n)),
      25_000,
      "Offline banner cleared on Answer",
    )
    timings.reconnect_answer_ms = Date.now() - tUp
    await sleep(600)
    nodes = await snap("09c-frontdesk-answer-reconnected")

    const noteField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
    if (noteField) {
      await tapNode(noteField, "Notes for Front Desk")
      await sleep(400)
      await typeText("Post on Gate 2")
      await sleep(400)
      await back()
      await sleep(400)
    }
    nodes = await snap("09c2-frontdesk-note-typed")
    const btn14 = findNode(nodes, (n) => /^14:00$/i.test(txt(n)))
    if (btn14) {
      const tA = Date.now()
      await tapNode(btn14, "14:00")
      await waitUntilGone((n) => /^14:00$/i.test(txt(n)), 20_000, "Front Desk form closed")
      timings.answer_frontdesk_ms = Date.now() - tA
      await sleep(2500)
      nodes = await snap("09d-after-answer-frontdesk")
    }
  }

  // 8. Reopen Weekend Bench -> check waiting colleague message pill (#2125) + wrapped text & Send now (#2152)!
  nodes = await returnToTabs()
  nodes = await tapTab(nodes, "Agents")
  await sleep(1000)
  nodes = await snap("10-home-after-answers")
  const leadHome = findNode(nodes, (n) => /Weekend Bench/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 2000)
  if (leadHome) {
    await tapNode(leadHome, "Open Weekend Bench for waiting pill")
    await sleep(1500)
    nodes = await snap("11-lead-with-waiting-pill")
    const waitPill = findNode(nodes, (n) => /message waiting|messages waiting/i.test(txt(n)))
    note("waiting_pill_seen", Boolean(waitPill))
    if (waitPill) {
      await tapNode(waitPill, "Open waiting message pill")
      await sleep(700)
      nodes = await snap("11b-waiting-sheet-open")
      const sendNowBtn = findNode(nodes, (n) => /^Send the waiting message now$/i.test(n.desc.trim()) || /^Send now$/i.test(txt(n)))
      const popoverNode = findNode(nodes, (n) => n.rid === "waiting-popover")
      note("waiting_send_now_visible", Boolean(sendNowBtn))
      note("waiting_popover_bounds", popoverNode?.bounds ?? null)
      note("waiting_send_now_bounds", sendNowBtn?.bounds ?? null)
      if (sendNowBtn) {
        const tSN = Date.now()
        // Tap exact visual center of visible Send now pill (note inverted bounds on Android: top > bottom!)
        const vx = Math.round((sendNowBtn.bounds[0] + sendNowBtn.bounds[2]) / 2)
        const vy = sendNowBtn.bounds[1] > sendNowBtn.bounds[3] ? sendNowBtn.bounds[3] - 52 : Math.round((sendNowBtn.bounds[1] + sendNowBtn.bounds[3]) / 2)
        say(`tap visual Send now pill at ${vx},${vy} (raw bounds=${JSON.stringify(sendNowBtn.bounds)})`)
        await adb("shell", "input", "tap", String(vx), String(vy))
        const wReply = await waitFor((n) => /Got Front Desk/i.test(txt(n)), 8_000, "Weekend Bench replied after visual Send now")
        note("visual_send_now_delivered", Boolean(wReply.hit))
        if (wReply.hit) timings.waiting_send_now_ms = Date.now() - tSN
        await sleep(500)
        nodes = await snap("11c-lead-after-send-now")
        note("waiting_popover_still_open_after_tap", nodes.some((n) => n.rid === "waiting-popover"))
      }
    }
  }

  // 9. Projects -> workshop -> Issues -> I-2 -> Start an agent (TEST F214 keyboard dismissal on Model & Role sheets!) -> pick Local Fast -> launch!
  nodes = await returnToTabs()
  nodes = await tapTab(nodes, "Projects")
  const ws2 = findNode(nodes, (n) => /\bworkshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (ws2) {
    await tapNode(ws2, "workshop")
    await sleep(800)
    nodes = await dumpUI()
  }
  const issuesLink = findNode(nodes, (n) => /^Issues$/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 900)
  if (issuesLink) {
    await tapNode(issuesLink, "Issues")
    await sleep(900)
    nodes = await snap("12-issues-list")

    const i2 = findNode(nodes, (n) => /tubeless sealant/i.test(txt(n)))
    if (i2) {
      await tapNode(i2, "I-2 Tubeless sealant guide")
      await sleep(800)
      nodes = await snap("13-issue-i2-detail")
      const startBtn = findNode(nodes, (n) => /Start an agent/i.test(txt(n)))
      if (startBtn) {
        await tapNode(startBtn, "Start an agent from I-2")
        await sleep(1000)
        nodes = await snap("14-new-agent-from-i2-kb-up")

        // Tap Model WHILE keyboard is still up (F214 #2074 test!)
        const modelBtn = findNode(nodes, (n) => /\bLocal\b/i.test(txt(n)) && n.bounds[1] > 200)
        if (modelBtn) {
          await tapNode(modelBtn, "Model picker with keyboard up")
          await sleep(800)
          nodes = await snap("14b-model-sheet-f214")
          const fastOpt = findNode(nodes, (n) => /Local Fast/i.test(txt(n)))
          note("f214_local_fast_visible", Boolean(fastOpt))
          if (fastOpt) {
            await tapNode(fastOpt, "Select Local Fast")
            await sleep(700)
          } else {
            await back()
          }
        }

        // Also check Role sheet clears nav pill
        nodes = await dumpUI()
        const roleBtn = findNode(nodes, (n) => /coordinator/i.test(txt(n)) && n.bounds[1] > 200)
        if (roleBtn) {
          await tapNode(roleBtn, "Role picker")
          await sleep(700)
          nodes = await snap("14c-role-sheet")
          await back()
        }

        // Launch agent
        nodes = await dumpUI()
        const launchBtn = findNode(nodes, (n) => n.rid === "start-agent" || /^Start$/i.test(txt(n)) || /^Send$/i.test(txt(n)))
        if (launchBtn) {
          const tI2 = Date.now()
          await tapNode(launchBtn, "Launch I-2 agent")
          await waitFor((n) => /sealant\.md/i.test(txt(n)), 30_000, "I-2 agent wrote sealant.md")
          timings.i2_agent_launch_ms = Date.now() - tI2
          await sleep(900)
          nodes = await snap("15-i2-agent-replied")
          await back()
          await sleep(800)
          nodes = await snap("15b-issue-i2-linked")
          await back()
          nodes = await dumpUI()
        }
      }
    }

    // 10. Open I-1 -> quick offline check -> reconnect -> move I-1 to In review!
    const i1 = findNode(nodes, (n) => /brake clinic cutoff/i.test(txt(n)))
    if (i1) {
      await tapNode(i1, "I-1 brake clinic cutoff")
      await sleep(800)
      nodes = await snap("16-issue-i1-detail")

      const tOffI1 = Date.now()
      await setNetwork(false)
      await waitFor((n) => /no internet|offline|cannot be reached|connecting|last seen/i.test(txt(n)), 15_000, "Offline on I-1")
      timings.offline_detect_issue_ms = Date.now() - tOffI1
      nodes = await snap("16b-issue-i1-offline")

      const tReI1 = Date.now()
      await setNetwork(true)
      await waitAndroidNetUp(25_000)
      await waitUntilGone((n) => /no internet|offline|cannot be reached|connecting|last seen/i.test(txt(n)), 25_000, "Reconnected on I-1")
      timings.reconnect_issue_ms = Date.now() - tReI1
      await sleep(600)
      nodes = await dumpUI()

      const statusBtn = findNode(nodes, (n) => /In progress/i.test(txt(n)) && n.bounds[1] > 200)
      if (statusBtn) {
        await tapNode(statusBtn, "Status picker on I-1")
        await sleep(700)
        nodes = await snap("16c-issue-status-sheet")
        const inRev = findNode(nodes, (n) => /^In review$/i.test(txt(n)))
        if (inRev) {
          const tMv = Date.now()
          await tapNode(inRev, "In review")
          await waitFor((n) => /In review/i.test(txt(n)), 15_000, "I-1 moved to In review")
          timings.move_i1_ms = Date.now() - tMv
          await sleep(800)
          nodes = await snap("16d-issue-i1-in-review")
        }
      }
    }
  }
} finally {
  await setNetwork(true)
  await stopRecord(rec1, "/sdcard/core-1.mp4", path.join(OUT, "phone-core-1.mp4"))
  await stopRecord(rec2, "/sdcard/core-2.mp4", path.join(OUT, "phone-core-2.mp4"))
  const lc = await adb("logcat", "-d", "-s", "ReactNativeJS:E", "AndroidRuntime:E", "VibestIroh:E")
  fs.writeFileSync(path.join(OUT, "logcat-errors.txt"), lc.stdout)
  fs.writeFileSync(path.join(OUT, "ui-log.json"), JSON.stringify(uiLog, null, 2))
  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2))
  fs.writeFileSync(path.join(OUT, "notes.json"), JSON.stringify(notes, null, 2))
}
