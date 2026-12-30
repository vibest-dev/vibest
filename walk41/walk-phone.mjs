// Round 41 newcomer Android walk (origin/main APK paired against public README v0.0.12).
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
const inviteCmd = fs.readFileSync(path.join(OUT, "invite-cmd-secret.txt"), "utf8").trim()
say(`Loaded phoneLink=${Boolean(phoneLink)} inviteCmd=${Boolean(inviteCmd)}`)

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)
await adb("logcat", "-c")

// 0. Undisturbed cold launch measurement (no uiautomator polling during screenrecord!)
const launchRec = childProcess.spawn(
  "adb",
  ["shell", "screenrecord", "--bit-rate", "2000000", "--time-limit", "15", "/sdcard/launch.mp4"],
  { stdio: "ignore" },
)
await sleep(400)
const tCold = Date.now()
const amStart = await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
timings.am_start_ms = Date.now() - tCold
note("am_start_out", amStart.out)
await sleep(7000)
await stopRecord(launchRec, "/sdcard/launch.mp4", path.join(OUT, "launch.mp4"))

const rec = childProcess.spawn(
  "adb",
  ["shell", "screenrecord", "--bit-rate", "2000000", "--time-limit", "178", "/sdcard/phone.mp4"],
  { stdio: "ignore" },
)

try {
  // 1. Inspect fresh Connect screen (#2083 wording)
  let nodes = await snap("01-connect")

  // 2. Try the demo -> Settings -> Leave the demo (verify F209 fix: does it return to Connect?)
  const demoBtn = findNode(nodes, (n) => /try the demo/i.test(`${n.text} ${n.desc}`))
  if (demoBtn) {
    const tDemo = Date.now()
    await tapNode(demoBtn, "Try the demo")
    await waitFor((n) => /Demo/i.test(`${n.text} ${n.desc}`), 15_000, "Demo banner")
    timings.open_demo_ms = Date.now() - tDemo
    await sleep(1500)
    nodes = await snap("02-demo-home")

    const settingsBtn = findNode(nodes, (n) => /settings/i.test(`${n.desc} ${n.rid} ${n.text}`))
    if (settingsBtn) {
      await tapNode(settingsBtn, "Settings in demo")
      await sleep(800)
      nodes = await snap("03-demo-settings")

      const leaveBtn = findNode(nodes, (n) => /leave the demo|exit demo/i.test(`${n.text} ${n.desc}`))
      if (leaveBtn) {
        await tapNode(leaveBtn, "Leave the demo")
        await sleep(1200)
        nodes = await snap("04a-after-leave-demo")
      }
    }
  }

  // Ensure back on Connect screen if Leave the demo stayed in Settings
  const addEnvBtn = findNode(nodes, (n) => /add an environment/i.test(`${n.text} ${n.desc}`))
  if (addEnvBtn) {
    note("leave_demo_stayed_on_settings", true)
    await tapNode(addEnvBtn, "Add an environment")
    await sleep(800)
    nodes = await snap("04b-connect-after-add-env")
  } else {
    note("leave_demo_returned_to_connect", true)
  }

  // 3. Test pasting v0.0.12's printed CLI command into "Or paste the link" if field exists
  const linkInput = findNode(nodes, (n) => n.cls === "android.widget.EditText")
  if (linkInput) {
    await tapNode(linkInput, "Or paste the link input")
    await sleep(400)
    await adb("shell", "input", "text", "vibest%senvironment%sadd%shost%s--invite%svbi1_example")
    await sleep(500)
    await adb("shell", "input", "keyevent", "66")
    await sleep(800)
    nodes = await snap("05a-paste-cli-cmd")
  }

  // 4. Pair using the real decoded QR link from public v0.0.12!
  if (!phoneLink) {
    say("ERROR: no decoded QR link available for pairing")
    process.exit(1)
  }
  say("Opening decoded QR link from public v0.0.12...")
  const tOpenLink = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor(
    (n) => n.rid === "connect-go" || /connect to this/i.test(`${n.text} ${n.desc}`),
    25_000,
    "Connect confirm dialog",
  )
  timings.link_to_confirm_ms = Date.now() - tOpenLink
  nodes = await snap("05b-connect-confirm")

  const goBtn =
    findNode(nodes, (n) => n.rid === "connect-go") ??
    findNode(nodes, (n) => /^Connect$/i.test(n.text) && n.clickable) ??
    findNode(nodes, (n) => /^Connect$/i.test(n.text))
  if (goBtn) {
    const tPair = Date.now()
    await tapNode(goBtn, "Connect confirm button")
    await waitFor(
      (n) => /bookshop|Weekend|Saturday|hours\.md|agent-/i.test(`${n.text} ${n.desc} ${n.rid}`),
      45_000,
      "Paired Home with bookshop agent",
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

  // 5. Projects -> bookshop
  const projTab = findNode(nodes, (n) => /^Projects$/i.test(n.text) || /^Projects$/i.test(n.desc))
  if (projTab) {
    await tapNode(projTab, "Projects tab")
    await sleep(900)
    nodes = await snap("07-projects")

    const shopRow = findNode(nodes, (n) => /bookshop/i.test(`${n.text} ${n.desc}`))
    if (shopRow) {
      await tapNode(shopRow, "bookshop project")
      await sleep(900)
      nodes = await snap("08-project-bookshop")
    }
  }

  // 6. Open Noah's agent conversation
  let agentRow =
    findNode(nodes, (n) => /^agent-/.test(n.rid)) ??
    findNode(nodes, (n) => /Vibest\/bookshop|Weekend|Saturday|Updated/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 220)
  if (!agentRow) {
    const agentsTab = findNode(nodes, (n) => /^Agents$/i.test(n.text) || /^Agents$/i.test(n.desc))
    if (agentsTab) {
      await tapNode(agentsTab, "Agents tab")
      await sleep(800)
      nodes = await dumpUI()
      agentRow =
        findNode(nodes, (n) => /^agent-/.test(n.rid)) ??
        findNode(nodes, (n) => /Vibest\/bookshop|Weekend|Saturday|bookshop|Updated/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 220)
    }
  }

  if (agentRow) {
    const tChat = Date.now()
    await tapNode(agentRow, "Open bookshop agent chat")
    await waitFor((n) => /19:00|story hour|Updated Saturday|file/i.test(`${n.text} ${n.desc}`), 20_000, "Chat messages")
    timings.open_chat_ms = Date.now() - tChat
    await sleep(800)
    nodes = await snap("09-chat-initial")

    // 7. Verify F238: Chat model sheet title ("Model" vs "Pi")
    const modelPill = findNode(nodes, (n) => /^Local$/i.test(n.text.trim()) || /Local/i.test(n.desc) && n.bounds[1] > 1600)
    if (modelPill) {
      await tapNode(modelPill, "Chat model pill")
      await sleep(800)
      await snap("10a-chat-model-sheet")
      await back()
      nodes = await dumpUI()
    }

    // 8. Verify F238: Chat '/' menu hides internal agent skills
    const input =
      findNode(nodes, (n) => n.cls === "android.widget.EditText") ??
      findNode(nodes, (n) => /message|reply|ask|write|follow-up/i.test(`${n.text} ${n.desc}`))
    if (input) {
      await tapNode(input, "Chat input for slash")
      await sleep(400)
      await adb("shell", "input", "text", "/")
      await sleep(900)
      await snap("10b-chat-slash")
      await adb("shell", "input", "keyevent", "67") // Backspace
      await sleep(400)
      await back() // dismiss keyboard
      nodes = await dumpUI()
    }

    // 9. Tap changed files pill
    const filesBtn = findNode(nodes, (n) => /1 file|file changed|changes|\+\d/i.test(`${n.text} ${n.desc}`))
    if (filesBtn) {
      const tDiff = Date.now()
      await tapNode(filesBtn, "Open changed files")
      await waitFor((n) => /hours\.md/i.test(`${n.text} ${n.desc}`), 15_000, "Changes hours.md")
      timings.open_changes_ms = Date.now() - tDiff
      await sleep(700)
      await snap("11-changes-before")
      await back()
      nodes = await dumpUI()
    }

    // 10. Send follow-up from Android
    const input2 =
      findNode(nodes, (n) => n.cls === "android.widget.EditText") ??
      findNode(nodes, (n) => /message|reply|ask|write|follow-up/i.test(`${n.text} ${n.desc}`))
    if (input2) {
      await tapNode(input2, "Chat input")
      await sleep(400)
      await adb("shell", "input", "text", "Also%sadd%sFriday%slate%snight%s18:00-20:00%sto%shours.md")
      await sleep(500)
      nodes = await snap("12a-followup-typed")
      const sendBtn =
        findNode(nodes, (n) => /^send$/i.test(`${n.text} ${n.desc}`) || /send/i.test(`${n.rid} ${n.desc}`)) ??
        findNode(nodes, (n) => n.clickable && n.bounds[0] > 850 && n.bounds[1] > 1000)
      if (sendBtn) {
        const tSend = Date.now()
        await tapNode(sendBtn, "Send follow-up")
        await waitFor((n) => /Friday late night/i.test(`${n.text} ${n.desc}`) && /Added Friday/i.test(`${n.text} ${n.desc}`), 30_000, "Follow-up reply")
        timings.phone_followup_reply_ms = Date.now() - tSend
        await sleep(800)
        nodes = await snap("12b-chat-after-followup")

        const filesBtn2 = findNode(nodes, (n) => /1 file|file changed|changes|\+\d/i.test(`${n.text} ${n.desc}`))
        if (filesBtn2) {
          await tapNode(filesBtn2, "Open updated changes")
          await sleep(900)
          await snap("13-changes-after")
          await back()
        }
      }
    }
    await back()
    await sleep(700)
  }

  // 11. New Agent sheet (verify F199, F214, F238 Role bottom padding & Model sheet)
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
    nodes = await snap("14a-new-agent")

    const rolePill = findNode(nodes, (n) => /general|coordinator|role/i.test(`${n.text} ${n.desc}`) && n.clickable)
    if (rolePill) {
      await tapNode(rolePill, "Role picker")
      await sleep(800)
      await snap("14b-new-agent-role")
      await back()
      nodes = await dumpUI()
    }

    const modelPill2 = findNode(nodes, (n) => /Local/i.test(`${n.text} ${n.desc}`) && n.clickable)
    if (modelPill2) {
      await tapNode(modelPill2, "Model picker")
      await sleep(800)
      await snap("14c-new-agent-model")
      await back()
      nodes = await dumpUI()
    }

    await back()
    await sleep(600)
    nodes = await dumpUI()
  }

  // 12. Settings & paired environment detail (check #2100 push notifications UI & v0.0.12 compatibility)
  const gear = findNode(nodes, (n) => /settings/i.test(`${n.desc} ${n.rid} ${n.text}`))
  if (gear) {
    await tapNode(gear, "Settings")
    await sleep(800)
    nodes = await snap("15a-settings")
    const comp = findNode(nodes, (n) => /connected|this computer|ubuntu|fv-az|ip-/i.test(`${n.text} ${n.desc}`) && n.bounds[1] > 250 && n.bounds[1] < 1600)
    if (comp) {
      await tapNode(comp, "Paired environment detail")
      await sleep(800)
      await snap("15b-computer-detail")
    }
  }
} finally {
  await stopRecord(rec, "/sdcard/phone.mp4", path.join(OUT, "phone.mp4"))
  const lc = await adb("logcat", "-d", "-t", "500")
  const filtered = lc.stdout
    .split("\n")
    .filter((l) => /vibest|ReactNativeJS|AndroidRuntime|FATAL|push|iroh/i.test(l))
    .slice(-150)
    .join("\n")
  fs.writeFileSync(path.join(OUT, "android-logcat.txt"), redact(filtered) + "\n")
  fs.writeFileSync(path.join(OUT, "phone-timings.json"), JSON.stringify({ timings, notes }, null, 2) + "\n")
  fs.writeFileSync(
    path.join(OUT, "phone-ui-texts.txt"),
    uiLog
      .map(
        (s) =>
          `=== ${s.name} ===\n` +
          s.items
            .map((i) => `${i.rid ? `[${i.rid}] ` : ""}${i.text || ""}${i.desc ? ` (desc: ${i.desc})` : ""}${i.enabled === false ? " [disabled]" : ""}`)
            .join("\n"),
      )
      .join("\n\n") + "\n",
  )
  say("Android walk finished.", JSON.stringify(timings))
}
