// Round 38 phone + terminal team walk on main (e7ac6bfef) over live iroh.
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
const kilnId = fs.readFileSync("/tmp/shop-kiln", "utf8").trim()
const displayId = fs.readFileSync("/tmp/shop-display", "utf8").trim()
const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

// Ensure >= 70 s have elapsed since setup so idle ages show >= 1m (F185 test!)
const setupDone = Number(fs.readFileSync("/tmp/shop-setup-done-epoch", "utf8").trim())
const elapsedSinceSetup = Date.now() / 1000 - setupDone
say(`Elapsed since team setup: ${elapsedSinceSetup.toFixed(1)}s`)
if (elapsedSinceSetup < 72) {
  const waitSec = Math.ceil(72 - elapsedSinceSetup)
  say(`Waiting ${waitSec}s so idle ages pass 1m before pre-restart check...`)
  await sleep(waitSec * 1000)
}

// Schedule user-created automation targeting Studio Lead due in 3 minutes (pending before restart, fires after!)
const autoCreateT0 = Date.now()
const autoRes = await vcmd([
  "automation", "create", "Studio cross-check",
  "Cross-check glaze and price cards.",
  "--at", "in 3 minutes",
  "--send-to", leadId,
])
timings.automation_create_ms = Date.now() - autoCreateT0
const autoId = (autoRes.out.match(/aut_[0-9A-Za-z]{26}/) ?? [])[0] ?? ""
note("studio_cross_check_created", { ok: autoRes.ok, id: autoId, out: autoRes.out.slice(0, 200) })

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-part1.mp4"], {
  stdio: "ignore",
})

try {
  // 1. Pre-pair Connect screen (#2083 wording check!)
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo|code/i.test(txt(n)), 60_000, "Connect screen")
  await sleep(800)
  let nodes = await snap("01-connect-before-pair")

  // 2. Pair over live iroh via decoded QR link
  const tPair = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  nodes = await snap("01b-connect-confirm")
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  const paired = await waitFor((n) => /Kiln|Studio Lead|stoneware firing/i.test(txt(n)), 45_000, "Agents home")
  timings.pair_ms = Date.now() - tPair
  await sleep(1000)

  // 3. Pre-restart tour: Home, Attention, Kiln form, Projects, Issues, Automation, Studio Lead Chat + Steps
  nodes = await snap("02-home-before")

  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("03-attention-before")

  // Open Kiln's form
  const kilnAsk = findNode(nodes, (n) => /stoneware firing/i.test(txt(n)) && n.bounds[1] > 180)
  if (kilnAsk) {
    await tapNode(kilnAsk, "Kiln question")
    await sleep(900)
    nodes = await snap("04-kiln-form-before")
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
    const issuesBtn = findNode(nodes, (n) => /\bIssues\b/i.test(txt(n)) && n.bounds[1] > 180)
    if (issuesBtn) {
      await tapNode(issuesBtn, "Issues")
      await sleep(900)
      nodes = await snap("07-issues-before")
      const i1 = findNode(nodes, (n) => /I-1|glaze cone/i.test(txt(n)) && n.bounds[1] > 200)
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

  // Automation tab (F196 + Open session check!)
  nodes = await tapTab(nodes, "Automation")
  await sleep(700)
  nodes = await snap("09-automation-list-before")

  const crossRow = findNode(nodes, (n) => /Studio cross-check/i.test(txt(n)))
  if (crossRow) {
    await tapNode(crossRow, "Studio cross-check")
    await sleep(900)
    nodes = await snap("10-automation-cross-check-before")
    nodes = await navUp(nodes)
  }

  const kilnAutoRow = findNode(nodes, (n) => /Kiln temp check/i.test(txt(n)))
  if (kilnAutoRow) {
    await tapNode(kilnAutoRow, "Kiln temp check")
    await sleep(900)
    nodes = await snap("11-automation-kiln-before")
    // Test Open session on Kiln temp check!
    const openSess = findNode(nodes, (n) => /Open session|Open Kiln|Open chat/i.test(txt(n)))
    if (openSess) {
      await tapNode(openSess, "Open session from Kiln temp check")
      await sleep(1200)
      nodes = await snap("11b-automation-opened-session")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }

  // Open Studio Lead chat & expand steps (F217: unquoted --title Kiln vs quoted --title "Display Desk")
  nodes = await tapTab(nodes, "Agents")
  const leadRow = findNode(nodes, (n) => /Studio Lead/i.test(txt(n)) && n.bounds[1] > 200)
  if (leadRow) {
    await tapNode(leadRow, "Studio Lead")
    await sleep(1000)
    nodes = await snap("12-lead-chat-before")
    const stepRow = findNode(nodes, (n) => /step/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 1900)
    if (stepRow) {
      await tapNode(stepRow, "Expand Studio Lead steps")
      await sleep(700)
      nodes = await snap("12b-lead-steps-before")
    }
  }

  // 4. Service restart in the middle (vibest server restart --yes) in a REAL PTY while Studio Lead Chat is open!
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

  // Navigate back to Home -> check Settings -> environment (F218 check!)
  nodes = await navUp(nodes)
  const gear = findNode(nodes, (n) => /settings/i.test(txt(n)) || n.rid === "settings-btn")
  if (gear) {
    await tapNode(gear, "Settings")
    await sleep(900)
    nodes = await snap("15a-settings-after-restart")
    const envRow = findNode(nodes, (n) => n.clickable && /Connected|Connecting|Offline/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 1000)
    if (envRow) {
      await tapNode(envRow, "Environment detail")
      await sleep(900)
      nodes = await snap("15b-settings-env-after-restart")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }

  // Check Home & Attention right after restart (F185 idle ages + F218 stopped Display Desk name + F74)
  nodes = await tapTab(nodes, "Agents")
  nodes = await snap("16-home-after-restart-live")

  // Also force-stop & relaunch Android to verify F185 with fresh state from server!
  await adb("shell", "am", "force-stop", APP)
  await sleep(700)
  const tRelaunch = Date.now()
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /Kiln|Studio Lead/i.test(txt(n)), 35_000, "Home after force-stop")
  timings.relaunch_after_restart_ms = Date.now() - tRelaunch
  await sleep(900)
  nodes = await snap("16b-home-after-restart-relaunch")

  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("17-attention-after-restart")

  // Stop part 1 recording cleanly and start part 2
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
  // 5. Answer Kiln's Attention form on phone after restart -> live 3-agent handoff (Kiln -> Display Desk -> Studio Lead)
  let nodes = await dumpUI()
  const kilnAsk2 = findNode(nodes, (n) => /stoneware firing/i.test(txt(n)) && n.bounds[1] > 180)
  await tapNode(kilnAsk2, "Kiln question after restart")
  await sleep(900)
  nodes = await snap("18-kiln-form-after-restart")

  const noteField = findNode(nodes, (n) => n.cls === "android.widget.EditText")
  if (noteField) {
    await tapNode(noteField, "Your note")
    await sleep(400)
    await typeText("Hold 15 min at peak")
    await sleep(500)
    await back()
    await sleep(500)
    nodes = await snap("18b-kiln-form-typed")
  }

  const cone6 = findNode(nodes, (n) => n.clickable && hasExact(n, /^Cone 6 \(1222 C\)$/i))
  const tAns1 = Date.now()
  await tapNode(cone6, "Cone 6 (1222 C)")
  await waitUntilGone((n) => n.clickable && hasExact(n, /^Cone 6 \(1222 C\)$/i), 20_000, "Kiln form closed")
  timings.answer_kiln_ms = Date.now() - tAns1
  await sleep(1500)
  nodes = await snap("19-after-kiln-answer")

  // Answer Display Desk's open question too so Attention clears cleanly!
  const dispAsk = findNode(nodes, (n) => /table layout/i.test(txt(n)) && n.bounds[1] > 180)
  if (dispAsk) {
    await tapNode(dispAsk, "Display Desk question")
    await sleep(900)
    nodes = await snap("19b-display-form-after-restart")
    const twoTables = findNode(nodes, (n) => n.clickable && hasExact(n, /^Two long tables$/i))
    if (twoTables) {
      const tAns2 = Date.now()
      await tapNode(twoTables, "Two long tables")
      await waitUntilGone((n) => n.clickable && hasExact(n, /^Two long tables$/i), 20_000, "Display form closed")
      timings.answer_display_ms = Date.now() - tAns2
      await sleep(1500)
      nodes = await snap("19c-attention-cleared")
    }
  }

  // Wait up to 120 s for pre-restart Studio cross-check automation to fire
  say("Waiting for Studio cross-check automation to fire...")
  for (let i = 0; i < 60; i++) {
    const r = await vcmd(["automation", "ls", "--json"])
    try {
      const parsed = JSON.parse(r.stdout)
      const list = parsed.data ?? parsed
      const item = list.find((a) => a.name === "Studio cross-check")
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
  await sleep(3000)

  // 6. Inspect Automation list & finished Studio cross-check detail (F196 + F76 + Open session on done!)
  nodes = await tapTab(await dumpUI(), "Automation")
  await sleep(800)
  nodes = await snap("20-automation-list-after")

  const crossDone = findNode(nodes, (n) => /Studio cross-check/i.test(txt(n)))
  if (crossDone) {
    await tapNode(crossDone, "Studio cross-check (done)")
    await sleep(900)
    nodes = await snap("21-automation-done-detail")
    const openDone = findNode(nodes, (n) => /Open session|Open Studio Lead|Open chat/i.test(txt(n)))
    if (openDone) {
      await tapNode(openDone, "Open session from done automation")
      await sleep(1200)
      nodes = await snap("22-lead-chat-from-done-automation")
    } else {
      nodes = await navUp(nodes)
      nodes = await tapTab(nodes, "Agents")
      const lead2 = findNode(nodes, (n) => /Studio Lead/i.test(txt(n)) && n.bounds[1] > 200)
      if (lead2) {
        await tapNode(lead2, "Studio Lead")
        await sleep(1000)
        nodes = await snap("22-lead-chat-final")
      }
    }
  }

  // Tap Display Desk sender card in Studio Lead's chat to jump directly to Display Desk!
  const senderCard = findNode(nodes, (n) => /Display Desk/i.test(txt(n)) && n.bounds[1] > 250 && n.bounds[1] < 1950)
  if (senderCard) {
    await tapNode(senderCard, "Display Desk sender card")
    await sleep(1000)
    nodes = await snap("23-display-from-sender")
    nodes = await navUp(nodes)
  }
  nodes = await navUp(nodes)

  // Projects -> shop final team + Issues final (I-1 and I-2 in review)
  nodes = await tapTab(nodes, "Projects")
  const shopRow2 = findNode(nodes, (n) => /\bshop\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)
  if (shopRow2) {
    await tapNode(shopRow2, "shop final")
    await sleep(900)
    nodes = await snap("24-shop-final")
    const issuesBtn2 = findNode(nodes, (n) => /\bIssues\b/i.test(txt(n)) && n.bounds[1] > 180)
    if (issuesBtn2) {
      await tapNode(issuesBtn2, "Issues final")
      await sleep(900)
      nodes = await snap("25-issues-final")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }

  // Archive Kiln in terminal and check how Phone Automation displays an active automation targeting an archived agent!
  await vcmd(["archive", kilnId, "--yes"])
  await sleep(1500)
  nodes = await tapTab(await dumpUI(), "Automation")
  await sleep(900)
  const kilnAutoArch = findNode(nodes, (n) => /Kiln temp check/i.test(txt(n)))
  if (kilnAutoArch) {
    await tapNode(kilnAutoArch, "Kiln temp check (target archived)")
    await sleep(900)
    nodes = await snap("26-automation-archived-target-phone")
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
