// Round 46 phone + terminal team walk on main (8bff61acc + android-main-apk-45) over live iroh.
import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const APK = process.env.APK
const PICS = path.join(OUT, "pics")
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
    const hit = findNode(nodes, pred)
    if (hit) return { hit, nodes, ms: Date.now() - start }
    await sleep(300)
  }
  say(`TIMEOUT waiting for ${label} after ${timeoutMs}ms`)
  return { hit: null, nodes: await dumpUI(), ms: Date.now() - start }
}

const waitUntilGone = async (pred, timeoutMs = 25_000, label = "gone") => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    if (!findNode(nodes, pred)) return { ok: true, nodes, ms: Date.now() - start }
    await sleep(300)
  }
  say(`TIMEOUT waiting until gone: ${label}`)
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

const leadId = fs.readFileSync("/tmp/shop-lead", "utf8").trim()
const crateId = fs.readFileSync("/tmp/shop-crate", "utf8").trim()
const soundId = fs.readFileSync("/tmp/shop-sound", "utf8").trim()
const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

// Ensure >= 70 s have elapsed since setup so idle ages show >= 1m (F185 check)
const setupDone = Number(fs.readFileSync("/tmp/shop-setup-done-epoch", "utf8").trim())
const elapsedSinceSetup = Date.now() / 1000 - setupDone
say(`Elapsed since team setup: ${elapsedSinceSetup.toFixed(1)}s`)
if (elapsedSinceSetup < 72) {
  const waitSec = Math.ceil(72 - elapsedSinceSetup)
  say(`Waiting ${waitSec}s so idle ages pass 1m before pre-restart check...`)
  await sleep(waitSec * 1000)
}

// Schedule user-created automation targeting Floor Lead due in 3 minutes (pending before restart, fires after!)
const autoCreateT0 = Date.now()
const autoRes = await vcmd([
  "automation", "create", "Floor cross-check",
  "Cross-check crate tags and listening sheet.",
  "--at", "in 3 minutes",
  "--session", leadId,
])
timings.automation_create_ms = Date.now() - autoCreateT0
const autoId = (autoRes.out.match(/aut_[0-9A-Za-z]{26}/) ?? [])[0] ?? ""
note("floor_cross_check_created", { ok: autoRes.ok, id: autoId, out: autoRes.out.slice(0, 200) })

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-part1.mp4"], {
  stdio: "ignore",
})

try {
  // 1. Pre-pair Connect screen & pairing over live iroh
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo|code/i.test(txt(n)), 60_000, "Connect screen")
  await sleep(800)
  let nodes = await snap("01-connect-before-pair")

  const tPair = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  nodes = await snap("01b-connect-confirm")
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  await waitFor((n) => /Crate Picker|Floor Lead|front crate/i.test(txt(n)), 45_000, "Agents home")
  timings.pair_ms = Date.now() - tPair
  await sleep(1000)

  // 2. Pre-restart tour: Home (thing tiles #2126, Needs you order F238), Attention, Crate form, Projects, Issues, Automation (active Remove F235 + Open chat/session), Floor Lead Chat (#2125 pills, Model+Effort sheet F243, peer notice F227)
  nodes = await snap("02-home-before")

  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("03-attention-before")

  const crateAsk = findNode(nodes, (n) => /front crate/i.test(txt(n)) && n.bounds[1] > 180)
  if (crateAsk) {
    await tapNode(crateAsk, "Crate Picker question")
    await sleep(900)
    nodes = await snap("04-crate-form-before")
    nodes = await navUp(nodes)
  }

  // Projects -> shop -> Issues -> I-1
  nodes = await tapTab(nodes, "Projects")
  nodes = await snap("05-projects-list")
  const shopRow = findNode(nodes, (n) => /\bshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (shopRow) {
    await tapNode(shopRow, "shop project")
    await sleep(900)
    nodes = await snap("06-project-shop-before")
    // Open Sound Desk (stopped) from shop to verify F227 peer-link notice without raw ses_...
    const soundRow = findNode(nodes, (n) => /Sound Desk/i.test(txt(n)) && n.bounds[1] > 500 && n.bounds[1] < 2000)
    if (soundRow) {
      await tapNode(soundRow, "Sound Desk from shop")
      await sleep(1000)
      nodes = await snap("06b-sound-desk-peer-notice")
      nodes = await navUp(nodes)
    }
    const issuesBtn = findNode(nodes, (n) => /\bIssues\b/i.test(txt(n)) && n.bounds[1] > 180)
    if (issuesBtn) {
      await tapNode(issuesBtn, "Issues")
      await sleep(900)
      nodes = await snap("07-issues-before")
      const i1 = findNode(nodes, (n) => /I-1|jazz and soul/i.test(txt(n)) && n.bounds[1] > 200)
      if (i1) {
        await tapNode(i1, "I-1")
        await sleep(900)
        nodes = await snap("08-issue-1-before")
        nodes = await navUp(nodes)
      }
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }

  // Automation tab: verify active Remove (F235 #2098) on Weekend flyer check + Open chat/session on Bin restock check
  nodes = await tapTab(nodes, "Automation")
  await sleep(700)
  nodes = await snap("09-automation-list-before")

  const flyerRow = findNode(nodes, (n) => /Weekend flyer check/i.test(txt(n)))
  if (flyerRow) {
    await tapNode(flyerRow, "Weekend flyer check")
    await sleep(900)
    nodes = await snap("09b-automation-active-detail")
    const removeBtn = findNode(nodes, (n) => n.clickable && hasExact(n, /^Remove$/i))
    if (removeBtn) {
      await tapNode(removeBtn, "Remove active automation")
      await sleep(700)
      nodes = await snap("09c-automation-active-remove-confirm")
      const confirmRm = findNode(nodes, (n) => n.clickable && hasExact(n, /^Remove$/i) && n.bounds[1] > 1000) ?? findNode(nodes, (n) => n.clickable && hasExact(n, /^Remove$/i))
      if (confirmRm) {
        await tapNode(confirmRm, "Confirm remove active automation")
        await sleep(1000)
        nodes = await snap("09d-automation-after-active-remove")
      }
    } else {
      nodes = await navUp(nodes)
    }
  }

  const binAutoRow = findNode(nodes, (n) => /Bin restock check/i.test(txt(n)))
  if (binAutoRow) {
    await tapNode(binAutoRow, "Bin restock check")
    await sleep(900)
    nodes = await snap("10-automation-bin-before")
    const openSess = findNode(nodes, (n) => /Open chat|Open session|Open Crate Picker/i.test(txt(n)))
    if (openSess) {
      await tapNode(openSess, "Open chat from Bin restock check")
      await sleep(1200)
      nodes = await snap("10b-automation-opened-crate")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }

  // Open Floor Lead chat -> inspect #2125 agents pill, Model+Effort sheet (F243), and expanded steps (F217)
  nodes = await tapTab(nodes, "Agents")
  const leadRow = findNode(nodes, (n) => /Floor Lead/i.test(txt(n)) && n.bounds[1] > 200)
  if (leadRow) {
    await tapNode(leadRow, "Floor Lead")
    await sleep(1000)
    nodes = await snap("11-lead-chat-before")
    // Check agents pill (#2125) if visible above composer
    const agentsPill = findNode(nodes, (n) => /2 agents|agents/i.test(txt(n)) && n.bounds[1] > 1400 && n.bounds[1] < 2200)
    if (agentsPill) {
      await tapNode(agentsPill, "Agents pill in Chat")
      await sleep(700)
      nodes = await snap("11b-lead-agents-pill-open")
      await back()
      await sleep(600)
      nodes = await dumpUI()
    }
    // Check Model + Effort sheet height (F243 #2107)
    const modelPill = findNode(nodes, (n) => /\bLocal\b/i.test(txt(n)) && n.bounds[1] > 1700)
    if (modelPill) {
      await tapNode(modelPill, "Model pill")
      await sleep(800)
      nodes = await snap("11c-lead-model-effort-sheet")
      await back()
      await sleep(600)
      nodes = await dumpUI()
    }
    const stepRow = findNode(nodes, (n) => /step/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 1900)
    if (stepRow) {
      await tapNode(stepRow, "Expand Floor Lead steps")
      await sleep(700)
      nodes = await snap("12-lead-steps-before")
    }
  }

  // 3. Service restart in the middle (vibest server restart --yes) in a REAL PTY while Floor Lead Chat is open!
  say("=== RUNNING vibest server restart --yes IN REAL PTY ===")
  const restartT0 = Date.now()
  const restartProc = sh("script", ["-qec", "stty cols 100 rows 30; vibest server restart --yes", "/dev/null"], { cwd: SHOP })
  await sleep(600)
  nodes = await snap("13a-during-restart-chat-600ms")
  const restartRes = await restartProc
  timings.server_restart_pty_ms = Date.now() - restartT0
  fs.writeFileSync(path.join(OUT, "restart-pty.txt"), restartRes.out)
  say(`vibest server restart --yes finished in ${timings.server_restart_pty_ms}ms (code=${restartRes.code})`)
  await sleep(1200)
  nodes = await snap("13b-during-restart-chat-after-cmd")

  // Wait for Android live auto-reconnect over iroh without restarting the app
  const reconnT0 = Date.now()
  await sleep(1500)
  await waitUntilGone((n) => /reconnecting|cannot be reached|connecting|offline/i.test(txt(n)), 25_000, "iroh reconnect")
  timings.phone_reconnect_after_restart_ms = Date.now() - reconnT0
  await sleep(1200)
  nodes = await snap("14-after-restart-chat")

  // Check Home & Attention right after restart + force-stop & relaunch
  nodes = await navUp(nodes)
  nodes = await tapTab(nodes, "Agents")
  nodes = await snap("15-home-after-restart-live")

  await adb("shell", "am", "force-stop", APP)
  await sleep(700)
  const tRelaunch = Date.now()
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /Crate Picker|Floor Lead/i.test(txt(n)), 35_000, "Home after force-stop")
  timings.relaunch_after_restart_ms = Date.now() - tRelaunch
  await sleep(900)
  nodes = await snap("15b-home-after-restart-relaunch")

  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("16-attention-after-restart")

  rec.kill("SIGINT")
  await sleep(1500)
} catch (err) {
  say("ERROR in part 1:", err?.stack || err)
  try { rec.kill("SIGINT") } catch {}
  throw err
}

const rec2 = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-part2.mp4"], {
  stdio: "ignore",
})

try {
  // 4. Answer Crate Picker's Attention form after restart -> triggers live 3-agent handoff (Crate Picker -> wakes stopped Sound Desk -> Floor Lead)
  let nodes = await dumpUI()
  const crateAsk2 = findNode(nodes, (n) => /front crate/i.test(txt(n)) && n.bounds[1] > 180)
  await tapNode(crateAsk2, "Crate Picker question after restart")
  await sleep(900)
  nodes = await snap("17-crate-form-after-restart")

  const noteField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
  if (noteField) {
    await tapNode(noteField, "Crate note")
    await sleep(400)
    await typeText("Keep mint sleeves behind counter")
    await sleep(500)
    await back()
    await sleep(500)
    nodes = await snap("17b-crate-form-typed")
  }

  const monoBtn = findNode(nodes, (n) => n.clickable && hasExact(n, /^Original US mono$/i))
  const tAns1 = Date.now()
  await tapNode(monoBtn, "Original US mono")
  await waitUntilGone((n) => n.clickable && hasExact(n, /^Original US mono$/i), 20_000, "Crate form closed")
  timings.answer_crate_ms = Date.now() - tAns1
  await sleep(1500)
  nodes = await snap("18-after-crate-answer")

  // Answer Sound Desk's open question too
  const soundAsk = findNode(nodes, (n) => /listening room/i.test(txt(n)) && n.bounds[1] > 180)
  if (soundAsk) {
    await tapNode(soundAsk, "Sound Desk question")
    await sleep(900)
    nodes = await snap("18b-sound-form-after-restart")
    const boothsBtn = findNode(nodes, (n) => n.clickable && hasExact(n, /^Two headphone booths$/i))
    if (boothsBtn) {
      const tAns2 = Date.now()
      await tapNode(boothsBtn, "Two headphone booths")
      await waitUntilGone((n) => n.clickable && hasExact(n, /^Two headphone booths$/i), 20_000, "Sound form closed")
      timings.answer_sound_ms = Date.now() - tAns2
      await sleep(1500)
      nodes = await snap("18c-attention-cleared")
    }
  }

  // Wait up to 120 s for pre-restart Floor cross-check automation to fire
  say("Waiting for Floor cross-check automation to fire...")
  for (let i = 0; i < 60; i++) {
    const r = await vcmd(["automation", "ls", "--json"])
    try {
      const parsed = JSON.parse(r.stdout)
      const list = parsed.data ?? parsed
      const item = list.find((a) => a.name === "Floor cross-check")
      if (item && (item.lastRunAt || item.status === "completed" || item.status === "done" || item.status === "finished")) {
        note("automation_fired", item)
        break
      }
    } catch {
      if (/completed|done|finished|lastRunAt/i.test(r.stdout)) {
        note("automation_fired_raw", r.stdout.slice(0, 300))
        break
      }
    }
    await sleep(2000)
  }
  await sleep(2500)

  // 5. Inspect finished automation detail & jump into Floor Lead Chat
  nodes = await tapTab(await dumpUI(), "Automation")
  await sleep(800)
  nodes = await snap("19-automation-list-after")

  const crossDone = findNode(nodes, (n) => /Floor cross-check/i.test(txt(n)))
  if (crossDone) {
    await tapNode(crossDone, "Floor cross-check (done)")
    await sleep(900)
    nodes = await snap("20-automation-done-detail")
    const openDone = findNode(nodes, (n) => /Open chat|Open session|Open Floor Lead/i.test(txt(n)))
    if (openDone) {
      await tapNode(openDone, "Open chat from done automation")
      await sleep(1200)
      nodes = await snap("21-lead-chat-from-done-automation")
    }
  }

  // 6. Test folded running turn (#2121) + waiting message pill row (#2125) live in Floor Lead Chat!
  const chatInput = findNode(nodes, (n) => n.cls === "android.widget.EditText")
  if (chatInput) {
    await tapNode(chatInput, "Chat composer")
    await sleep(400)
    await typeText("Check turntable needles")
    await sleep(400)
    nodes = await dumpUI()
    const sendBtn = findNode(nodes, (n) => n.clickable && /Send/i.test(txt(n)) && n.bounds[1] > 1200)
    if (sendBtn) {
      await tapNode(sendBtn, "Send Check turntable needles")
      await sleep(1400)
      // Dismiss keyboard briefly or keep open to snap running folded step + queue a follow-up!
      await back()
      await sleep(500)
      nodes = await snap("22a-lead-running-folded-step")
      // Queue follow-up while 6s command is still running -> tests waiting pill (#2125)!
      const chatInput2 = findNode(nodes, (n) => n.cls === "android.widget.EditText")
      if (chatInput2) {
        await tapNode(chatInput2, "Chat composer while working")
        await sleep(300)
        await typeText("Also check slipmats")
        await sleep(300)
        nodes = await dumpUI()
        const sendBtn2 = findNode(nodes, (n) => n.clickable && /Send/i.test(txt(n)) && n.bounds[1] > 1200)
        if (sendBtn2) {
          await tapNode(sendBtn2, "Queue follow-up")
          await sleep(600)
          await back()
          await sleep(500)
          nodes = await snap("22b-lead-pills-working-and-waiting")
          const waitPill = findNode(nodes, (n) => /waiting/i.test(txt(n)) && n.bounds[1] > 1400)
          if (waitPill) {
            await tapNode(waitPill, "Waiting pill")
            await sleep(600)
            nodes = await snap("22c-lead-waiting-sheet")
            await back()
          }
        }
      }
      await sleep(11000)
      nodes = await snap("22d-lead-after-running-and-followup")
    }
  }

  // Tap Sound Desk sender card if visible, or go to Projects -> shop final & Issues final
  nodes = await navUp(nodes)
  nodes = await tapTab(nodes, "Projects")
  const shopRow2 = findNode(nodes, (n) => /\bshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (shopRow2) {
    await tapNode(shopRow2, "shop final")
    await sleep(900)
    nodes = await snap("23-shop-final")
    const issuesBtn2 = findNode(nodes, (n) => /\bIssues\b/i.test(txt(n)) && n.bounds[1] > 180)
    if (issuesBtn2) {
      await tapNode(issuesBtn2, "Issues final")
      await sleep(900)
      nodes = await snap("24-issues-final")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }

  // 7. Archive Crate Picker in terminal and verify F232 (#2091) on Phone Automation ("Target archived", Pause hidden, Remove works!)
  await vcmd(["archive", crateId, "--yes"])
  await sleep(1500)
  nodes = await tapTab(await dumpUI(), "Automation")
  await sleep(900)
  nodes = await snap("25a-automation-list-after-archive")
  const binAutoArch = findNode(nodes, (n) => /Bin restock check/i.test(txt(n)))
  if (binAutoArch) {
    await tapNode(binAutoArch, "Bin restock check (target archived)")
    await sleep(900)
    nodes = await snap("25b-automation-archived-target-phone")
  }
} finally {
  try { rec2.kill("SIGINT") } catch {}
  await sleep(1500)
  await adb("pull", "/sdcard/phone-part1.mp4", path.join(OUT, "phone-part1.mp4"))
  await adb("pull", "/sdcard/phone-part2.mp4", path.join(OUT, "phone-part2.mp4"))
  fs.writeFileSync(path.join(OUT, "ui-log.json"), JSON.stringify(uiLog, null, 2))
  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2))
  fs.writeFileSync(path.join(OUT, "notes.json"), JSON.stringify(notes, null, 2))
  say("DONE walk-phone.mjs", JSON.stringify(timings))
}
