// Newcomer Android walk: Connect screen -> Try demo -> Leave demo -> Pair with public v0.0.12 invite -> Inspect bike-shop, Chat, Changes -> Send follow-up -> Verify diff & Settings.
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

const textsOf = (nodes) =>
  nodes
    .filter((n) => n.pkg === APP && (n.text || n.desc || n.rid))
    .map((n) => ({ text: n.text, desc: n.desc, rid: n.rid, clickable: n.clickable, bounds: n.bounds }))

const uiLog = []
const timings = {}

const snap = async (name) => {
  await sleep(400)
  const file = path.join(PICS, `${name}.png`)
  await sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`])
  const nodes = await dumpUI()
  const visible = textsOf(nodes)
  uiLog.push({ name, items: visible })
  say(`snap ${name} (${visible.length} nodes)`)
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

const back = async () => {
  say("key BACK")
  await adb("shell", "input", "keyevent", "4")
  await sleep(700)
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()
if (!phoneLink) {
  say("ERROR: no phone link in invite-secret.txt")
  process.exit(1)
}

// Install release APK
say("Installing fresh main Android APK...")
await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

// Start screenrecord in background (max 180s)
const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "2000000", "--time-limit", "178", "/sdcard/phone.mp4"], {
  stdio: "ignore",
})

try {
  // 1. Fresh launch -> Connect screen
  const tLaunch = Date.now()
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  const first = await waitFor((n) => /demo|connect|vibest|scan/i.test(`${n.text} ${n.desc}`), 60_000, "Connect screen")
  timings.cold_launch_connect_ms = Date.now() - tLaunch
  let nodes = await snap("01-connect")

  // 2. Try the demo -> inspect -> leave the demo
  const demoBtn = findNode(nodes, (n) => /try the demo/i.test(`${n.text} ${n.desc}`))
  if (demoBtn) {
    const tDemo = Date.now()
    await tapNode(demoBtn, "Try the demo")
    const demoLoaded = await waitFor((n) => /Demo/i.test(`${n.text} ${n.desc}`), 15_000, "Demo banner")
    timings.open_demo_ms = Date.now() - tDemo
    nodes = await snap("02-demo-home")

    const projTab = findNode(nodes, (n) => /^Projects$/i.test(n.text) || /^Projects$/i.test(n.desc))
    if (projTab) {
      await tapNode(projTab, "Projects tab in demo")
      await sleep(700)
      nodes = await snap("03-demo-projects")
    }

    const agentsTab = findNode(nodes, (n) => /^Agents$/i.test(n.text) || /^Agents$/i.test(n.desc))
    if (agentsTab) {
      await tapNode(agentsTab, "Agents tab in demo")
      await sleep(700)
      nodes = await dumpUI()
    }

    const settingsBtn = findNode(nodes, (n) => /settings/i.test(`${n.desc} ${n.rid} ${n.text}`))
    if (settingsBtn) {
      await tapNode(settingsBtn, "Settings in demo")
      await sleep(800)
      nodes = await snap("04-demo-settings")

      const leaveBtn = findNode(nodes, (n) => /leave the demo|exit demo/i.test(`${n.text} ${n.desc}`))
      if (leaveBtn) {
        await tapNode(leaveBtn, "Leave the demo")
        await waitFor((n) => /try the demo|scan|connect/i.test(`${n.text} ${n.desc}`), 15_000, "Return to Connect")
        nodes = await snap("05-after-leave-demo")
      }
    }
  }

  // 3. Pair using real public v0.0.12 invite link via Android deep link (exact user flow after tapping/scanning link)
  say("Opening real public v0.0.12 vibest://connect?link=... deep link...")
  const tOpenLink = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  const confirm = await waitFor(
    (n) => /connect/i.test(`${n.text} ${n.desc}`) && (/environment|computer|machine/i.test(`${n.text} ${n.desc}`) || n.rid === "connect-go"),
    25_000,
    "Connect confirm dialog",
  )
  timings.link_to_confirm_ms = Date.now() - tOpenLink
  nodes = await snap("06-connect-confirm")

  const goBtn =
    findNode(nodes, (n) => n.rid === "connect-go") ??
    findNode(nodes, (n) => /^Connect$/i.test(n.text) && n.clickable) ??
    findNode(nodes, (n) => /^Connect$/i.test(n.text))
  if (goBtn) {
    const tPair = Date.now()
    await tapNode(goBtn, "Connect confirm button")
    const paired = await waitFor(
      (n) => /bike-shop|Saturday|tune-up|hours\.md|agent-/i.test(`${n.text} ${n.desc} ${n.rid}`),
      45_000,
      "Paired Home with bike-shop agent",
    )
    timings.pair_to_home_ms = Date.now() - tPair
    await sleep(1000)
    nodes = await snap("07-home-paired")
  } else {
    say("WARNING: connect-go button not found")
  }

  // Check vibest environment ls from Linux side right after pairing
  const envLs = await sh("vibest", ["environment", "ls"])
  fs.writeFileSync(path.join(OUT, "13-environment-ls-after-pair.txt"), `exit=${envLs.code}\n${envLs.out}\n`)

  // 4. Open Projects tab -> bike-shop
  const projTab2 = findNode(nodes, (n) => /^Projects$/i.test(n.text) || /^Projects$/i.test(n.desc))
  if (projTab2) {
    await tapNode(projTab2, "Projects tab")
    await sleep(900)
    nodes = await snap("08-projects")

    const bikeRow = findNode(nodes, (n) => /bike-shop/i.test(`${n.text} ${n.desc}`))
    if (bikeRow) {
      await tapNode(bikeRow, "bike-shop project")
      await sleep(900)
      nodes = await snap("09-project-bike-shop")
    }
  }

  // 5. Open Maya's agent conversation
  let agentRow =
    findNode(nodes, (n) => /^agent-/.test(n.rid)) ??
    findNode(nodes, (n) => /Saturday|tune-up|coordinator|Pi/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 220)
  if (!agentRow) {
    const agentsTab2 = findNode(nodes, (n) => /^Agents$/i.test(n.text) || /^Agents$/i.test(n.desc))
    if (agentsTab2) {
      await tapNode(agentsTab2, "Agents tab")
      await sleep(800)
      nodes = await dumpUI()
      agentRow =
        findNode(nodes, (n) => /^agent-/.test(n.rid)) ??
        findNode(nodes, (n) => /Saturday|tune-up|bike-shop|Updated/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 220)
    }
  }

  if (agentRow) {
    const tChat = Date.now()
    await tapNode(agentRow, "Open bike-shop agent chat")
    await waitFor((n) => /17:00|flat-tire|Updated Saturday|file/i.test(`${n.text} ${n.desc}`), 20_000, "Chat messages")
    timings.open_chat_ms = Date.now() - tChat
    await sleep(600)
    nodes = await snap("10-chat-initial")

    // 6. Tap file-changed indicator to view diff
    const filesBtn = findNode(nodes, (n) => /1 file|file changed|changes|\+.*-/i.test(`${n.text} ${n.desc}`))
    if (filesBtn) {
      const tDiff = Date.now()
      await tapNode(filesBtn, "Open changed files")
      await waitFor((n) => /hours\.md/i.test(`${n.text} ${n.desc}`), 15_000, "Changes hours.md")
      timings.open_changes_ms = Date.now() - tDiff
      await sleep(600)
      nodes = await snap("11-changes-before")
      await back()
      nodes = await dumpUI()
    } else {
      say("Note: no file-changed pill visible on chat screen")
    }

    // 7. Send follow-up message from Android
    const input =
      findNode(nodes, (n) => n.cls === "android.widget.EditText") ??
      findNode(nodes, (n) => /message|reply|ask|write/i.test(`${n.text} ${n.desc}`))
    if (input) {
      await tapNode(input, "Chat input")
      await sleep(400)
      // Use adb input text (spaces as %s)
      await adb("shell", "input", "text", "Also%smention%sthe%sfree%sair%spump%soutside%sthe%sfront%sdoor%sin%shours.md")
      await sleep(500)
      nodes = await snap("12-followup-typed")
      const sendBtn =
        findNode(nodes, (n) => /^send$/i.test(`${n.text} ${n.desc}`) || /send/i.test(`${n.rid} ${n.desc}`)) ??
        findNode(nodes, (n) => n.clickable && n.bounds[0] > 850 && n.bounds[1] > 1200)
      if (sendBtn) {
        const tSend = Date.now()
        await tapNode(sendBtn, "Send follow-up")
        await waitFor((n) => /Added the free air pump/i.test(`${n.text} ${n.desc}`), 30_000, "Follow-up reply")
        timings.phone_followup_reply_ms = Date.now() - tSend
        await sleep(600)
        nodes = await snap("13-chat-after-followup")

        // Check updated diff
        const filesBtn2 = findNode(nodes, (n) => /1 file|file changed|changes|\+.*-/i.test(`${n.text} ${n.desc}`))
        if (filesBtn2) {
          await tapNode(filesBtn2, "Open updated changes")
          await sleep(900)
          nodes = await snap("14-changes-after")
          await back()
        }
      } else {
        say("WARNING: Send button not found")
      }
    } else {
      say("WARNING: Chat input not found")
    }
    await back()
    await sleep(600)
  }

  // 8. Check Settings and New Agent sheet
  nodes = await dumpUI()
  const agentsTab3 = findNode(nodes, (n) => /^Agents$/i.test(n.text) || /^Agents$/i.test(n.desc))
  if (agentsTab3) {
    await tapNode(agentsTab3, "Agents tab")
    await sleep(700)
    nodes = await dumpUI()
  }

  const fab = findNode(nodes, (n) => /new agent|start|compose|\+/i.test(`${n.desc} ${n.rid} ${n.text}`) && n.bounds[1] > 1500)
  if (fab) {
    await tapNode(fab, "New agent button")
    await sleep(800)
    nodes = await snap("15-new-agent")
    await back()
    await sleep(600)
    nodes = await dumpUI()
  }

  const gear = findNode(nodes, (n) => /settings/i.test(`${n.desc} ${n.rid} ${n.text}`))
  if (gear) {
    await tapNode(gear, "Settings")
    await sleep(800)
    nodes = await snap("16-settings")
    const comp = findNode(nodes, (n) => /connected|this computer|ubuntu|fv-az|ip-/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 250 && n.bounds[1] < 1400)
    if (comp) {
      await tapNode(comp, "Paired computer detail")
      await sleep(700)
      await snap("17-computer-detail")
    }
  }
} finally {
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1500)
  rec.kill()
  await adb("pull", "/sdcard/phone.mp4", path.join(OUT, "phone.mp4"))
  fs.writeFileSync(path.join(OUT, "phone-timings.json"), JSON.stringify(timings, null, 2) + "\n")
  fs.writeFileSync(
    path.join(OUT, "phone-ui-texts.txt"),
    uiLog
      .map(
        (s) =>
          `=== ${s.name} ===\n` +
          s.items.map((i) => `${i.rid ? `[${i.rid}] ` : ""}${i.text || ""}${i.desc ? ` (desc: ${i.desc})` : ""}`).join("\n"),
      )
      .join("\n\n") + "\n",
  )
  say("Android walk finished.", JSON.stringify(timings))
}
