// Round 48 Android less-is-more walk: every screen, menu, sheet, setting, and text on origin/main + live iroh.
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

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1400000", "--time-limit", "178", "/sdcard/phone-r48.mp4"], {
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
    await snap("01b-connect-paste")
    await back()
  }

  // Pair over live iroh
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  nodes = await snap("01c-connect-confirm")
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  await waitFor((n) => /Bookshop Lead|Shelf Check/i.test(txt(n)), 45_000, "Agents home")
  await sleep(1200)

  // 2. Home / Agents tab (verify #2158 Shelf Check stopped unread!) + Search
  nodes = await snap("02-home-agents")
  await adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
  await sleep(600)
  await snap("02a-home-scrolled")
  await adb("shell", "input", "swipe", "540", "700", "540", "1700", "300")
  await sleep(600)
  nodes = await dumpUI()
  const searchBtn = findNode(nodes, (n) => /search/i.test(txt(n)) && n.bounds[1] < 320)
  if (searchBtn) {
    await tapNode(searchBtn, "Home Search")
    await sleep(600)
    await snap("02b-home-search")
    await back()
    await sleep(500)
    await back()
    await sleep(400)
    nodes = await dumpUI()
  }

  // 3. New agent sheet + pickers
  const newBtn = findNode(nodes, (n) => /new agent/i.test(txt(n)) || n.rid === "new-agent")
  if (await tapNode(newBtn, "New agent FAB")) {
    await sleep(800)
    nodes = await snap("03-new-agent")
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
    nodes = await navUp(nodes)
  }

  // 4. Attention tab + choice + unasked
  nodes = await tapTab(nodes, "Attention")
  nodes = await snap("04-attention-list")
  const mysteryQ = findNode(nodes, (n) => /Winter Mystery/i.test(txt(n)))
  if (await tapNode(mysteryQ, "Open mystery question")) {
    await sleep(800)
    nodes = await snap("04b-attention-choice")
    nodes = await navUp(nodes)
  }
  const unaskedQ = findNode(nodes, (n) => /bookmarks/i.test(txt(n)))
  if (await tapNode(unaskedQ, "Open unasked attention")) {
    await sleep(800)
    nodes = await snap("04c-attention-unasked")
    nodes = await navUp(nodes)
  }

  // 5. Projects tab + shop + Issues + detail + status + docs
  nodes = await tapTab(nodes, "Projects")
  nodes = await snap("05-projects-list")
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
      const iss1 = findNode(nodes, (n) => /Order winter mystery/i.test(txt(n)))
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
    await snap("05h-project-docs")
    nodes = await navUp(nodes)
  }

  // 6. Automation tab + active detail + paused + remove dialog + archived-target
  nodes = await tapTab(nodes, "Automation")
  nodes = await snap("06-automation-list")
  const monRow = findNode(nodes, (n) => /Monday shelf check/i.test(txt(n)))
  if (await tapNode(monRow, "Monday shelf check")) {
    await sleep(800)
    nodes = await snap("06b-auto-recurring")
    const rmBtn = findNode(nodes, (n) => hasExact(n, /^Remove$/i))
    if (rmBtn) {
      await tapNode(rmBtn, "Open Remove dialog on active")
      await sleep(600)
      await snap("06d-auto-remove-dialog")
      await back()
      nodes = await dumpUI()
    }
    nodes = await navUp(nodes)
  }
  const archRow = findNode(nodes, (n) => /Old invoice ping/i.test(txt(n)))
  if (await tapNode(archRow, "Old invoice ping")) {
    await sleep(800)
    await snap("06f-auto-archived")
    nodes = await navUp(nodes)
  }

  // 7. Live paired Agent Chat (Bookshop Lead): steps, Changes, About, Model+Effort (#2107), +, /, @
  nodes = await tapTab(nodes, "Agents")
  const leadRow = findNode(nodes, (n) => /Bookshop Lead/i.test(txt(n)) && n.bounds[1] > 200)
  if (await tapNode(leadRow, "Open Bookshop Lead")) {
    await sleep(1000)
    nodes = await snap("07-chat-lead")
    const stepRow = findNode(nodes, (n) => /\d+\s+steps?/i.test(txt(n)))
    if (stepRow) {
      await tapNode(stepRow, "Expand steps")
      await sleep(600)
      nodes = await snap("07b-chat-steps")
    }
    const chgBtn = findNode(nodes, (n) => /\d+\s+files?/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
    if (chgBtn) {
      await tapNode(chgBtn, "Open Changes")
      await sleep(900)
      await snap("07c-chat-changes")
      nodes = await navUp(nodes)
    }
    const infoBtn = findNode(nodes, (n) => /about|info|details|more/i.test(txt(n)) && n.bounds[1] < 320)
    if (infoBtn) {
      await tapNode(infoBtn, "About this agent")
      await sleep(700)
      await snap("07d-chat-about")
      await adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
      await sleep(500)
      await snap("07d2-chat-about-scrolled")
      await closeSheet()
      nodes = await dumpUI()
    }
    const modelBtn = findNode(nodes, (n) => /\blocal\b/i.test(txt(n)) && n.clickable && n.bounds[1] > 1000)
    if (modelBtn) {
      await tapNode(modelBtn, "Chat model+effort picker")
      await sleep(700)
      await snap("07e-chat-model")
      await closeSheet()
      nodes = await dumpUI()
    }
    const addBtn = findNode(nodes, (n) => n.rid === "add-files")
    if (addBtn) {
      await tapNode(addBtn, "Chat attach (+)")
      await sleep(700)
      await snap("07f-chat-attach")
      await closeSheet()
      nodes = await dumpUI()
    }
    const mi = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")
    if (mi) {
      await tapNode(mi, "Composer")
      await sleep(400)
      await adb("shell", "input", "text", "/")
      await sleep(700)
      await snap("07g-chat-slash")
      await adb("shell", "input", "keyevent", "67")
      await sleep(300)
      await adb("shell", "input", "text", "@")
      await sleep(700)
      await snap("07h-chat-at")
      await back()
      await sleep(400)
    }
    nodes = await navUp(nodes)
  }

  // 8. Settings tab (paired) + env detail + Add env + scrolled + Demo LAST
  nodes = await tapTab(nodes, "Settings")
  nodes = await snap("08-settings")
  const envRow = findNode(nodes, (n) => /ip-|ubuntu|runner|computer|this computer/i.test(txt(n)) && n.clickable && n.bounds[1] > 200)
  if (envRow) {
    await tapNode(envRow, "Open paired environment detail")
    await sleep(700)
    await snap("08b-settings-env-detail")
    nodes = await navUp(nodes)
  }
  const addEnvBtn = findNode(nodes, (n) => /add an environment|add.*computer/i.test(txt(n)))
  if (addEnvBtn) {
    await tapNode(addEnvBtn, "Add an environment")
    await sleep(700)
    await snap("08c-settings-add-env")
    nodes = await navUp(nodes)
  }
  await adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
  await sleep(600)
  nodes = await snap("08d-settings-scrolled")
  const demoBtn = findNode(nodes, (n) => /show the demo/i.test(txt(n)))
  if (demoBtn) {
    await tapNode(demoBtn, "Show the demo")
    await sleep(900)
    nodes = await snap("08e-demo-home")
    nodes = await tapTab(nodes, "Settings")
    await snap("08f-demo-settings")
  }
} finally {
  rec.kill("SIGINT")
  await sleep(1500)
  await adb("pull", "/sdcard/phone-r48.mp4", path.join(OUT, "phone-r48.mp4"))
  fs.writeFileSync(path.join(OUT, "phone-ui-texts.json"), JSON.stringify(uiLog, null, 2))
  fs.writeFileSync(path.join(OUT, "notes.json"), JSON.stringify(notes, null, 2))
}
