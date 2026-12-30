// Round 40 Android less-is-more walk: every screen, menu, sheet, setting, and text on live iroh.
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
  if (!node?.bounds) {
    note(`missing_node_${label}`, true)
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
    const found = findNode(nodes, pred)
    if (found) return { ok: true, node: found, nodes, ms: Date.now() - start }
    await sleep(300)
  }
  say(`TIMEOUT waiting for: ${label}`)
  return { ok: false, nodes: await dumpUI(), ms: Date.now() - start }
}

const back = async () => {
  await adb("shell", "input", "keyevent", "4")
  await sleep(700)
}
const navUp = async (nodes) => {
  const up = findNode(nodes, (n) => hasExact(n, /^(Navigate up|Back)$/i))
  if (up) {
    await tapNode(up, "Navigate up")
    await sleep(700)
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
    note(`missing_tab_${tabName}`, true)
    return nodes
  }
  await tapNode(tab, `${tabName} tab`)
  await sleep(800)
  return await dumpUI()
}
const closeSheet = async () => {
  await back()
  await sleep(500)
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()
await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1400000", "--time-limit", "178", "/sdcard/phone-r40.mp4"], {
  stdio: "ignore",
})

try {
  // 1. Connect screen BEFORE pairing
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo|code|environment/i.test(txt(n)), 60_000, "Connect screen")
  let nodes = await snap("01-connect")
  const pasteBtn = findNode(nodes, (n) => /paste/i.test(txt(n)))
  if (pasteBtn) {
    await tapNode(pasteBtn, "Or paste the link")
    await sleep(700)
    nodes = await snap("01b-connect-paste")
    await back()
  }

  // Pair over live iroh
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  nodes = await snap("01c-connect-confirm")
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  await waitFor((n) => /Workshop Lead|Brake Bench/i.test(txt(n)), 45_000, "Agents home")
  await sleep(1200)

  // 2. Home / Agents tab + Search
  nodes = await snap("02-home-agents")
  const searchBtn = findNode(nodes, (n) => /search/i.test(txt(n)) && n.bounds[1] < 320)
  if (searchBtn) {
    await tapNode(searchBtn, "Home Search")
    await sleep(600)
    nodes = await snap("02b-home-search")
    await back()
    await sleep(500)
    nodes = await dumpUI()
  }

  // 3. New agent sheet + every picker (Project, Role, Model, Attach)
  const newBtn = findNode(nodes, (n) => /new agent/i.test(txt(n)) || n.rid === "new-agent")
  if (await tapNode(newBtn, "New agent FAB")) {
    await sleep(800)
    nodes = await snap("03-new-agent")
    // Dismiss keyboard if open so chips are visible
    await back()
    await sleep(500)
    nodes = await snap("03b-new-agent-nokb")

    for (const [label, re] of [
      ["03c-picker-project", /\bshop\b/i],
      ["03d-picker-role", /\b(general|coordinator|no role|role)\b/i],
      ["03e-picker-model", /\blocal\b/i],
      ["03f-picker-attach", /attach|\+|add file/i],
    ]) {
      const chip = findNode(nodes, (n) => n.clickable && re.test(txt(n)) && n.bounds[1] > 400)
      if (chip) {
        await tapNode(chip, label)
        await sleep(700)
        await snap(label)
        await closeSheet()
        nodes = await dumpUI()
      } else {
        note(`missing_chip_${label}`, true)
      }
    }
    await navUp(nodes)
    nodes = await dumpUI()
  }

  // 4. Attention tab + choice form + unasked note
  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("04-attention-list")
  const brakeQ = findNode(nodes, (n) => /brake pads/i.test(txt(n)))
  if (await tapNode(brakeQ, "Open brake pad question")) {
    await sleep(800)
    nodes = await snap("04b-attention-choice")
    nodes = await navUp(nodes)
  }
  const unaskedQ = findNode(nodes, (n) => /storage crate|chain links/i.test(txt(n)))
  if (await tapNode(unaskedQ, "Open unasked attention")) {
    await sleep(800)
    nodes = await snap("04c-attention-unasked")
    nodes = await navUp(nodes)
  }

  // 5. Projects tab + shop detail + docs detail + Issues + filter + detail + status sheet
  nodes = await tapTab(nodes, "Projects")
  nodes = await snap("05-projects-list")
  const pSearch = findNode(nodes, (n) => /search/i.test(txt(n)) && n.bounds[1] < 320)
  if (pSearch) {
    await tapNode(pSearch, "Projects Search")
    await sleep(500)
    await snap("05b-projects-search")
    await back()
    nodes = await dumpUI()
  }
  const shopRow = findNode(nodes, (n) => /\bshop\b/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (await tapNode(shopRow, "Open project shop")) {
    await sleep(900)
    nodes = await snap("05c-project-shop")
    const issuesBtn = findNode(nodes, (n) => /issues/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
    if (await tapNode(issuesBtn, "Open shop issues")) {
      await sleep(900)
      nodes = await snap("05d-issues-list")
      const filterBtn = findNode(nodes, (n) => /open|in progress|done|all/i.test(txt(n)) && n.clickable && n.bounds[1] < 600)
      if (filterBtn) {
        await tapNode(filterBtn, "Issue filter")
        await sleep(500)
        await snap("05e-issues-filter")
        await back()
        nodes = await dumpUI()
      }
      const iss1 = findNode(nodes, (n) => /Order winter brake pads/i.test(txt(n)))
      if (await tapNode(iss1, "Open issue 1")) {
        await sleep(800)
        nodes = await snap("05f-issue-detail")
        const statusChip = findNode(nodes, (n) => hasExact(n, /^(Open|In progress|Done|Todo|Closed)$/i) || /status/i.test(txt(n)))
        if (statusChip) {
          await tapNode(statusChip, "Issue status sheet")
          await sleep(600)
          await snap("05g-issue-status-sheet")
          await closeSheet()
          nodes = await dumpUI()
        }
        nodes = await navUp(nodes)
      }
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  }
  const docsRow = findNode(nodes, (n) => /\bdocs\b/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (await tapNode(docsRow, "Open project docs")) {
    await sleep(800)
    nodes = await snap("05h-project-docs")
    nodes = await navUp(nodes)
  }

  // 6. Automation tab + active detail + paused + finished + remove dialog (cancel)
  nodes = await tapTab(nodes, "Automation")
  nodes = await snap("06-automation-list")
  const monRow = findNode(nodes, (n) => /Monday standup check/i.test(txt(n)))
  if (await tapNode(monRow, "Monday standup check")) {
    await sleep(800)
    nodes = await snap("06b-auto-recurring")
    const pauseBtn = findNode(nodes, (n) => hasExact(n, /^Pause$/i))
    if (pauseBtn) {
      await tapNode(pauseBtn, "Pause automation")
      await sleep(900)
      nodes = await snap("06c-auto-paused")
      const resumeBtn = findNode(nodes, (n) => hasExact(n, /^Resume$/i))
      if (resumeBtn) await tapNode(resumeBtn, "Resume automation")
      await sleep(800)
      nodes = await dumpUI()
    }
    const rmBtn = findNode(nodes, (n) => hasExact(n, /^Remove$/i))
    if (rmBtn) {
      await tapNode(rmBtn, "Open Remove dialog")
      await sleep(600)
      await snap("06d-auto-remove-dialog")
      await back()
      nodes = await dumpUI()
    }
    nodes = await navUp(nodes)
  }
  const doneRow = findNode(nodes, (n) => /Morning unlock check/i.test(txt(n)))
  if (doneRow) {
    await tapNode(doneRow, "Morning unlock check")
    await sleep(800)
    nodes = await snap("06e-auto-finished")
    nodes = await navUp(nodes)
  }

  // 7. Live paired Agent Chat (Workshop Lead): steps, info sheet, model picker, +, /, Changes
  nodes = await tapTab(nodes, "Agents")
  const leadRow = findNode(nodes, (n) => /Workshop Lead/i.test(txt(n)) && n.bounds[1] > 200)
  if (await tapNode(leadRow, "Open Workshop Lead")) {
    await sleep(1000)
    nodes = await snap("07-chat-lead")
    // Expand tool steps
    const stepRow = findNode(nodes, (n) => /\d+\s+steps?/i.test(txt(n)))
    if (stepRow) {
      await tapNode(stepRow, "Expand steps")
      await sleep(600)
      nodes = await snap("07b-chat-steps")
    }
    // Open Changes pill if visible
    const chgBtn = findNode(nodes, (n) => /\d+\s+files?/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
    if (chgBtn) {
      await tapNode(chgBtn, "Open Changes")
      await sleep(900)
      nodes = await snap("07c-chat-changes")
      nodes = await navUp(nodes)
    }
    // Info sheet (top-right button or header)
    const infoBtn = findNode(nodes, (n) => /info|details|more/i.test(txt(n)) && n.bounds[1] < 320)
    if (infoBtn) {
      await tapNode(infoBtn, "Chat info sheet")
      await sleep(700)
      await snap("07d-chat-info")
      await closeSheet()
      nodes = await dumpUI()
    }
    // Model picker if present
    const modelBtn = findNode(nodes, (n) => /\blocal\b/i.test(txt(n)) && n.clickable && n.bounds[1] > 1000)
    if (modelBtn) {
      await tapNode(modelBtn, "Chat model picker")
      await sleep(700)
      await snap("07e-chat-model")
      await closeSheet()
      nodes = await dumpUI()
    }
    // + Attach sheet
    const addBtn = findNode(nodes, (n) => n.rid === "add-files")
    if (addBtn) {
      await tapNode(addBtn, "Chat attach (+)")
      await sleep(700)
      await snap("07f-chat-attach")
      await closeSheet()
      nodes = await dumpUI()
    }
    // "/" slash menu
    const mi = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (mi) {
      await tapNode(mi, "Composer")
      await sleep(400)
      await adb("shell", "input", "text", "/")
      await sleep(700)
      await snap("07g-chat-slash")
      await back()
      await sleep(400)
    }
    nodes = await navUp(nodes)
  }

  // 8. Settings tab (paired) + computer detail + Add an environment + Demo LAST
  nodes = await tapTab(nodes, "Settings")
  nodes = await snap("08-settings")
  const envRow = findNode(nodes, (n) => /ip-|ubuntu|runner|computer|this computer/i.test(txt(n)) && n.clickable && n.bounds[1] > 200)
  if (envRow) {
    await tapNode(envRow, "Open paired environment detail")
    await sleep(700)
    nodes = await snap("08b-settings-env-detail")
    nodes = await navUp(nodes)
  }
  const addEnvBtn = findNode(nodes, (n) => /add an environment|add.*computer/i.test(txt(n)))
  if (addEnvBtn) {
    await tapNode(addEnvBtn, "Add an environment")
    await sleep(700)
    await snap("08c-settings-add-env")
    nodes = await navUp(nodes)
  }
  // Scroll Settings just in case
  await adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
  await sleep(600)
  nodes = await snap("08d-settings-scrolled")

  // Show the demo LAST
  const demoBtn = findNode(nodes, (n) => /show the demo/i.test(txt(n)))
  if (demoBtn) {
    await tapNode(demoBtn, "Show the demo")
    await sleep(900)
    nodes = await snap("08e-demo-home")
    nodes = await tapTab(nodes, "Settings")
    nodes = await snap("08f-demo-settings")
  }
} finally {
  await adb("shell", "sh", "-c", "kill -2 $(pidof screenrecord) 2>/dev/null || true")
  await sleep(1500)
  try { rec.kill() } catch {}
  await adb("pull", "/sdcard/phone-r40.mp4", path.join(OUT, "phone-r40.mp4"))
  fs.writeFileSync(path.join(OUT, "phone-notes.json"), JSON.stringify(notes, null, 2) + "\n")
  fs.writeFileSync(
    path.join(OUT, "phone-ui-texts.txt"),
    uiLog
      .map((s) => `=== ${s.name} ===\n` + s.items.map((i) => `${i.rid ? `[${i.rid}] ` : ""}${i.text || ""}${i.desc ? ` (desc: ${i.desc})` : ""}${i.enabled === false ? " [disabled]" : ""}`).join("\n"))
      .join("\n\n") + "\n",
  )
  say("Android Round 40 finished.")
}
