// Round 57 Android newcomer walk: fresh main APK paired against public the public release over live iroh.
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
const note = (k, v) => {
  say(`NOTE ${k}:`, JSON.stringify(v))
  notes.push({ k, v })
}

const snap = async (name) => {
  await sleep(500)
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
  if (!node?.bounds) {
    note(`missing_${label}`, true)
    return false
  }
  const [x, y] = center(node.bounds)
  say(`tap ${label || node.text || node.desc || node.rid} at ${x},${y}`)
  await adb("shell", "input", "tap", String(x), String(y))
  return true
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

const back = async () => {
  say("key BACK")
  await adb("shell", "input", "keyevent", "4")
  await sleep(700)
}

const stopRecord = async (proc, remotePath, localPath) => {
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  for (let i = 0; i < 20; i++) {
    const p = await adb("shell", "pidof", "screenrecord")
    if (!p.stdout.trim()) break
    await sleep(250)
  }
  try {
    proc.kill()
  } catch {}
  await adb("pull", remotePath, localPath)
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()
say(`Loaded phoneLink=${Boolean(phoneLink)}`)

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)
await adb("logcat", "-c")

// 0. Undisturbed cold launch measurement (no uiautomator dump during recording!)
const launchRec = childProcess.spawn(
  "adb",
  ["shell", "screenrecord", "--bit-rate", "2000000", "--time-limit", "15", "/sdcard/launch.mp4"],
  { stdio: "ignore" },
)
await sleep(500)
const tLaunch = Date.now()
const amStart = await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
timings.am_start_wall_ms = Date.now() - tLaunch
const mTotal = /TotalTime:\s*(\d+)/.exec(amStart.stdout)
if (mTotal) timings.am_start_total_ms = Number(mTotal[1])
await sleep(8000)
await stopRecord(launchRec, "/sdcard/launch.mp4", path.join(OUT, "launch.mp4"))

let nodes = await snap("01-connect")

// Main walk video
const walkRec = childProcess.spawn(
  "adb",
  ["shell", "screenrecord", "--bit-rate", "2000000", "--time-limit", "178", "/sdcard/phone.mp4"],
  { stdio: "ignore" },
)

try {
  // 1. Try the demo and Leave the demo (verifying return to Connect)
  const demoBtn = findNode(nodes, (n) => /Try the demo/i.test(`${n.text} ${n.desc}`))
  if (demoBtn) {
    await tapNode(demoBtn, "Try the demo")
    await waitFor((n) => /Demo|Needs you|Projects/i.test(`${n.text} ${n.desc}`), 15_000, "Demo home")
    await sleep(600)
    nodes = await snap("02-demo-home")

    const gear = findNode(nodes, (n) => /Settings/i.test(`${n.text} ${n.desc}`) || n.rid === "settings-button")
    if (gear) {
      await tapNode(gear, "Demo Settings")
      await sleep(700)
      nodes = await snap("03-demo-settings")
      const leaveBtn = findNode(nodes, (n) => /Leave the demo/i.test(`${n.text} ${n.desc}`))
      if (leaveBtn) {
        await tapNode(leaveBtn, "Leave the demo")
        await waitFor((n) => /Connect|Scan|Settings → Environments/i.test(`${n.text} ${n.desc}`), 12_000, "Return to Connect")
        await sleep(500)
        nodes = await snap("04-after-leave-demo")
      }
    }
  }

  // 2. Pair via decoded ANSI QR link from public the public release
  const tOpenLink = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", phoneLink, APP)
  await waitFor(
    (n) => /connect-go/i.test(n.rid) || /^Connect$/i.test(n.text.trim()) || /Pair|This computer/i.test(`${n.text} ${n.desc}`),
    20_000,
    "Connect confirm dialog",
  )
  timings.link_to_confirm_ms = Date.now() - tOpenLink
  nodes = await snap("05-connect-confirm")

  const goBtn =
    findNode(nodes, (n) => n.rid === "connect-go") ??
    findNode(nodes, (n) => /^Connect$/i.test(n.text) && n.clickable) ??
    findNode(nodes, (n) => /^Connect$/i.test(n.text))
  if (goBtn) {
    const tPair = Date.now()
    await tapNode(goBtn, "Connect confirm button")
    await waitFor(
      (n) => /greenhouse|Greenhouse|seed swap|schedule\.md|Nursery/i.test(`${n.text} ${n.desc} ${n.rid}`),
      45_000,
      "Paired Home with greenhouse",
    )
    timings.pair_to_home_ms = Date.now() - tPair
    await sleep(1500)
    nodes = await snap("06-home-paired")
  } else {
    note("missing_connect_go", true)
  }

  const envLs = await sh("vibest", ["environment", "ls"])
  fs.writeFileSync(path.join(OUT, "13-environment-ls-after-pair.txt"), `exit=${envLs.code}\n${envLs.out}\n`)
  const devLs = await sh("vibest", ["device", "ls"])
  fs.writeFileSync(path.join(OUT, "14-device-ls-after-pair.txt"), `exit=${devLs.code}\n${devLs.out}\n`)

  // 3. Attention tab + unasked item (verify #2160 header title "Attention" not "Answer")
  const attTab = findNode(nodes, (n) => /^Attention$/i.test(n.text) || /^Attention$/i.test(n.desc))
  if (attTab) {
    await tapNode(attTab, "Attention tab")
    await sleep(800)
    nodes = await snap("07a-attention-list")
    const unasked = findNode(nodes, (n) => /potting workshop|advance signup/i.test(`${n.text} ${n.desc}`))
    if (unasked) {
      await tapNode(unasked, "Unasked attention item")
      await sleep(700)
      await snap("07b-attention-unasked")
      await back()
      nodes = await dumpUI()
    }
  }

  // 4. Projects -> greenhouse (verify #2160 agent count & sections & no redundant bare "Pi")
  const projTab = findNode(nodes, (n) => /^Projects$/i.test(n.text) || /^Projects$/i.test(n.desc))
  if (projTab) {
    await tapNode(projTab, "Projects tab")
    await sleep(800)
    nodes = await snap("08a-projects")
    const ghRow = findNode(nodes, (n) => /greenhouse/i.test(`${n.text} ${n.desc}`))
    if (ghRow) {
      await tapNode(ghRow, "greenhouse project")
      await sleep(900)
      nodes = await snap("08b-project-greenhouse")
    }
  }

  // 5. Open Elena's coordinator chat
  let agentRow =
    findNode(nodes, (n) => /Greenhouse schedule|Vibest\/greenhouse|Summary from both|seed swap/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 220) ??
    findNode(nodes, (n) => /^agent-/.test(n.rid))
  if (!agentRow) {
    const agentsTab = findNode(nodes, (n) => /^Agents$/i.test(n.text) || /^Agents$/i.test(n.desc))
    if (agentsTab) {
      await tapNode(agentsTab, "Agents tab")
      await sleep(800)
      nodes = await dumpUI()
      agentRow =
        findNode(nodes, (n) => /Greenhouse schedule|Vibest\/greenhouse|Summary from both|seed swap/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 220) ??
        findNode(nodes, (n) => /^agent-/.test(n.rid))
    }
  }

  if (agentRow) {
    const tChat = Date.now()
    await tapNode(agentRow, "Open greenhouse coordinator chat")
    await waitFor((n) => /seed swap|19:00|schedule\.md|file/i.test(`${n.text} ${n.desc}`), 20_000, "Chat messages")
    timings.open_chat_ms = Date.now() - tChat
    await sleep(800)
    nodes = await snap("09-chat-initial")

    // 6. Chat Model + Effort sheet (verify #2107 fix: Effort clears Android nav pill!)
    const modelPill = findNode(nodes, (n) => /Local/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 1600)
    if (modelPill) {
      await tapNode(modelPill, "Chat model pill")
      await sleep(800)
      await snap("10a-chat-model-sheet")
      await back()
      nodes = await dumpUI()
    }

    // 7. Chat '/' and '@' menus
    const input =
      findNode(nodes, (n) => n.cls === "android.widget.EditText") ??
      findNode(nodes, (n) => /message|reply|ask|write|follow-up/i.test(`${n.text} ${n.desc}`))
    if (input) {
      await tapNode(input, "Chat input for /")
      await sleep(400)
      await adb("shell", "input", "text", "/")
      await sleep(800)
      await snap("10b-chat-slash")
      await adb("shell", "input", "keyevent", "67")
      await sleep(300)
      await adb("shell", "input", "text", "@")
      await sleep(900)
      await snap("10c-chat-at")
      await adb("shell", "input", "keyevent", "67")
      await sleep(300)
      await back()
      nodes = await dumpUI()
    }

    // 8. Changes before phone edit
    const filesBtn = findNode(nodes, (n) => /1 file|file changed|changes|\+\d/i.test(`${n.text} ${n.desc}`))
    if (filesBtn) {
      const tDiff = Date.now()
      await tapNode(filesBtn, "Open changed files")
      await waitFor((n) => /schedule\.md/i.test(`${n.text} ${n.desc}`), 15_000, "Changes schedule.md")
      timings.open_changes_ms = Date.now() - tDiff
      await sleep(700)
      await snap("11-changes-before")
      await back()
      nodes = await dumpUI()
    }

    // 9. Send follow-up edit from Android phone
    const input2 =
      findNode(nodes, (n) => n.cls === "android.widget.EditText") ??
      findNode(nodes, (n) => /message|reply|ask|write|follow-up/i.test(`${n.text} ${n.desc}`))
    if (input2) {
      await tapNode(input2, "Chat input")
      await sleep(400)
      await adb("shell", "input", "text", "Also%sadd%sSunday%spotting%sworkshop%s10:00-12:00%sto%sschedule.md")
      await sleep(500)
      nodes = await snap("12a-followup-typed")
      const sendBtn =
        findNode(nodes, (n) => /^send$/i.test(`${n.text} ${n.desc}`) || /send/i.test(`${n.rid} ${n.desc}`)) ??
        findNode(nodes, (n) => n.clickable && n.bounds[0] > 850 && n.bounds[1] > 1000)
      if (sendBtn) {
        const tSend = Date.now()
        await tapNode(sendBtn, "Send follow-up")
        await waitFor((n) => /glasshouse|Added Sunday potting workshop/i.test(`${n.text} ${n.desc}`), 30_000, "Phone follow-up reply")
        timings.followup_reply_ms = Date.now() - tSend
        await sleep(900)
        nodes = await snap("12b-followup-reply")

        // Check updated Changes
        const filesBtn2 = findNode(nodes, (n) => /1 file|file changed|changes|\+\d/i.test(`${n.text} ${n.desc}`))
        if (filesBtn2) {
          await tapNode(filesBtn2, "Open updated Changes")
          await waitFor((n) => /potting workshop|glasshouse/i.test(`${n.text} ${n.desc}`), 15_000, "Updated schedule.md diff")
          await sleep(700)
          await snap("13-changes-after")
          await back()
          nodes = await dumpUI()
        }
      }
    }

    // Back to Agents Home
    await back()
    nodes = await dumpUI()
    const agentsTab = findNode(nodes, (n) => /^Agents$/i.test(n.text) || /^Agents$/i.test(n.desc))
    if (agentsTab) {
      await tapNode(agentsTab, "Agents tab")
      await sleep(600)
      nodes = await dumpUI()
    }
  }

  // 10. New agent sheet (verify coordinator default #2108, Role & Model sheets, Pi picker)
  const newBtn = findNode(nodes, (n) => /New agent/i.test(`${n.text} ${n.desc}`) || n.rid === "new-agent")
  if (newBtn) {
    await tapNode(newBtn, "New agent")
    await sleep(900)
    await back() // dismiss keyboard cleanly
    await sleep(500)
    nodes = await snap("14a-new-agent")

    const roleChip = findNode(nodes, (n) => /coordinator|general/i.test(`${n.text} ${n.desc}`))
    if (roleChip) {
      await tapNode(roleChip, "Role picker")
      await sleep(700)
      await snap("14b-new-agent-role")
      await back()
      nodes = await dumpUI()
    }

    const modelChip = findNode(nodes, (n) => /Local/i.test(`${n.text} ${n.desc}`))
    if (modelChip) {
      await tapNode(modelChip, "Model picker")
      await sleep(700)
      await snap("14c-new-agent-model")
      await back()
      nodes = await dumpUI()
    }

    await back()
    await sleep(600)
    nodes = await dumpUI()
  }

  // 11. Settings, then one chat message. The gear is only on the Agents page.
  const onAgents = async () => {
    for (let i = 0; i < 6; i++) {
      const now = await dumpUI()
      if (findNode(now, (n) => n.desc === "Settings" && n.clickable)) return now
      const tab = findNode(now, (n) => n.desc === "Agents" && /FrameLayout/.test(n.cls))
      if (tab) await tapNode(tab, "Agents tab")
      else await back()
      await sleep(800)
    }
    return dumpUI()
  }
  nodes = await onAgents()
  const gear = findNode(nodes, (n) => n.desc === "Settings" && n.clickable)
  if (gear) {
    await tapNode(gear, "Paired Settings")
    await sleep(800)
    await snap("15-settings-paired")
    await back()
    nodes = await onAgents()
  } else {
    note("settings_not_found", true)
    await snap("15-settings-missing")
  }
  const row = findNode(nodes, (n) => /Vibest\/greenhouse/i.test(`${n.text} ${n.desc}`))
  if (row) {
    await tapNode(row, "Open greenhouse chat again")
    await waitFor((n) => n.cls === "android.widget.EditText", 15_000, "Chat field again")
    nodes = await dumpUI()
    const input3 = findNode(nodes, (n) => n.cls === "android.widget.EditText")
    if (input3) {
      await tapNode(input3, "Chat input for ferns")
      await sleep(400)
      await adb("shell", "input", "text", "The%sferns%swere%swatered.")
      await sleep(400)
      nodes = await snap("16-chat-typed")
      const sendBtn =
        findNode(nodes, (n) => /^send$/i.test(`${n.text} ${n.desc}`) || /send/i.test(n.rid)) ??
        findNode(nodes, (n) => n.clickable && n.bounds && n.bounds[0] > 850 && n.bounds[1] > 1000)
      if (sendBtn) {
        await tapNode(sendBtn, "Send ferns")
        await waitFor((n) => /Understood|ferns were watered/i.test(`${n.text} ${n.desc}`), 30_000, "Ferns reply")
        await sleep(800)
        await snap("16-chat-answer")
      }
    }
  }
} finally {
  await stopRecord(walkRec, "/sdcard/phone.mp4", path.join(OUT, "phone.mp4"))
  const lc = await adb("logcat", "-d", "-v", "time", "ReactNativeJS:V", "AndroidRuntime:E", "*:S")
  fs.writeFileSync(path.join(OUT, "android-logcat.txt"), redact(lc.stdout))
  fs.writeFileSync(path.join(OUT, "phone-ui-texts.txt"), JSON.stringify(uiLog, null, 2))
  fs.writeFileSync(path.join(OUT, "phone-timings.json"), JSON.stringify({ timings, notes }, null, 2))
  say("Done! Timings:", JSON.stringify(timings))
}
