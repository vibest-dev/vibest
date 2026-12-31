// Round 47 Pass 2 Android walk on origin/main over live iroh: About/Info, Projects->shop, Price Checker worktree Changes, Seed Counter Earlier/resume, Search.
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
    const found = findNode(nodes, pred)
    if (found) return { ok: true, node: found, nodes, ms: Date.now() - start }
    await sleep(300)
  }
  say(`TIMEOUT waiting for: ${label}`)
  return { ok: false, nodes: await dumpUI(), ms: Date.now() - start }
}

const navUp = async (nodes) => {
  const up = findNode(nodes, (n) => hasExact(n, /^(Navigate up|Back)$/i))
  if (up) {
    await tapNode(up, "Navigate up")
    await sleep(750)
    return await dumpUI()
  }
  await adb("shell", "input", "keyevent", "4")
  await sleep(750)
  return await dumpUI()
}

const tapTab = async (nodes, tabName) => {
  const tab = findNode(nodes, (n) => hasExact(n, new RegExp(`^${tabName}$`, "i")) && n.bounds[1] > 2050)
  if (!tab) {
    say(`WARN tab ${tabName} not found`)
    return nodes
  }
  await tapNode(tab, `${tabName} tab`)
  await sleep(900)
  return await dumpUI()
}

const ids = JSON.parse(fs.readFileSync("/tmp/r47-ids.json", "utf8"))
const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-r47-p2.mp4"], {
  stdio: "ignore",
})

try {
  // 1. Pair over live iroh
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo|code/i.test(txt(n)), 60_000, "Connect screen")
  const tPair = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  let nodes = await dumpUI()
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  await waitFor((n) => /Catalog Lead|Care Guide/i.test(txt(n)), 45_000, "Agents home")
  timings.pair_ms = Date.now() - tPair
  await sleep(900)

  // 2. Open Catalog Lead -> "About this agent" (check Line 21 actions: Stop / Put away / Archive?)
  nodes = await dumpUI()
  await tapNode(findNode(nodes, (n) => n.rid === "agent-Catalog Lead" || /Catalog Lead/i.test(txt(n))), "Open Catalog Lead")
  await sleep(1000)
  nodes = await dumpUI()
  const aboutBtn = findNode(nodes, (n) => /About this agent/i.test(n.desc))
  if (aboutBtn) {
    await tapNode(aboutBtn, "About this agent")
    await sleep(900)
    nodes = await snap("04-lead-about")
    await adb("shell", "input", "swipe", "540", "1750", "540", "650", "300")
    await sleep(600)
    nodes = await snap("04b-lead-about-scrolled")
    nodes = await navUp(nodes)
  }
  nodes = await navUp(nodes)

  // 3. Open Projects tab -> shop (inspect Price Checker worktree helper + Earlier: Seed Counter stopped, Old Order archived?)
  nodes = await tapTab(await dumpUI(), "Projects")
  nodes = await snap("07-projects-list")
  const shopRow = findNode(nodes, (n) => /\bshop\b/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (shopRow) {
    await tapNode(shopRow, "Open shop project")
    await sleep(1000)
    nodes = await snap("07b-project-shop-top")
    await adb("shell", "input", "swipe", "540", "1750", "540", "650", "300")
    await sleep(600)
    nodes = await snap("07c-project-shop-scrolled")
    await adb("shell", "input", "swipe", "540", "650", "540", "1750", "300")
    await sleep(600)
    nodes = await dumpUI()
  }

  // 4. Open Price Checker (worktree helper) and inspect its Changes (Line 14 worktree check!)
  const checkerRow = findNode(nodes, (n) => /Price Checker/i.test(txt(n)) && n.bounds[1] > 200)
  if (checkerRow) {
    await tapNode(checkerRow, "Open Price Checker")
    await sleep(1000)
    nodes = await snap("05-checker-chat")
    const cFiles = findNode(nodes, (n) => /\d+\s+files?/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
    if (cFiles) {
      const tC = Date.now()
      await tapNode(cFiles, "Price Checker Changes")
      await sleep(1300)
      timings.checker_changes_ms = Date.now() - tC
      nodes = await snap("05b-checker-changes-top")
      await adb("shell", "input", "swipe", "540", "1750", "540", "650", "300")
      await sleep(600)
      nodes = await snap("05c-checker-changes-scrolled")
      nodes = await navUp(nodes)
    }
    nodes = await navUp(nodes)
  } else {
    note("price_checker_not_in_project_shop", true)
  }

  // 5. Find stopped Seed Counter in Projects -> shop -> Earlier and resume it!
  nodes = await dumpUI()
  await adb("shell", "input", "swipe", "540", "1750", "540", "650", "300")
  await sleep(600)
  nodes = await dumpUI()
  const seedRow = findNode(nodes, (n) => /Seed Counter/i.test(txt(n)) && n.bounds[1] > 200)
  if (seedRow) {
    const tOpen = Date.now()
    await tapNode(seedRow, "Open stopped Seed Counter")
    await sleep(1100)
    timings.open_stopped_ms = Date.now() - tOpen
    nodes = await snap("08-stopped-seed-chat")

    // Also inspect About this agent on stopped Seed Counter
    const sAbout = findNode(nodes, (n) => /About this agent/i.test(n.desc))
    if (sAbout) {
      await tapNode(sAbout, "Stopped Seed Counter About")
      await sleep(800)
      nodes = await snap("08a-stopped-seed-about")
      nodes = await navUp(nodes)
    }

    const msgInput = findNode(nodes, (n) => n.rid === "message")
    if (msgInput) {
      await tapNode(msgInput, "Message input")
      await sleep(400)
      await adb("shell", "input", "text", "Double%scheck%sSungold%stomato%sseed%sprice")
      await sleep(500)
      nodes = await dumpUI()
      const sendBtn = findNode(nodes, (n) => n.rid === "send-or-stop")
      if (sendBtn) {
        const tResume = Date.now()
        await tapNode(sendBtn, "Send to resume Seed Counter")
        const res = await waitFor((n) => /Re-checked Sungold|3\.40 confirmed/i.test(txt(n)), 25_000, "Seed Counter resumed reply")
        timings.resume_stopped_ms = Date.now() - tResume
        note("resume_stopped_ok", res.ok)
        nodes = await snap("08b-seed-resumed")
      }
    }
    nodes = await navUp(await dumpUI())
  } else {
    note("seed_counter_missing_even_in_project_shop", true)
  }

  // 6. Archive Price Checker from terminal and watch Projects -> shop update live
  const tArch = Date.now()
  const archRes = await vcmd(["archive", ids.checker], SHOP)
  timings.terminal_archive_ms = Date.now() - tArch
  const refsRes = await sh("git", ["for-each-ref", "refs/vibest"], { cwd: SHOP })
  fs.writeFileSync(
    path.join(OUT, "terminal-archive-rescue.txt"),
    `=== vibest archive ${ids.checker} (exit=${archRes.code}) ===\n${archRes.out}\n\n=== git for-each-ref refs/vibest ===\n${refsRes.out}\n`,
  )
  await sleep(2000)
  nodes = await snap("09-shop-after-terminal-archive")
  nodes = await navUp(nodes)

  // 7. Search on Agents Home for "Old Order" (archived) and "Seed Counter" (resumed)
  nodes = await tapTab(await dumpUI(), "Agents")
  const searchBtn = findNode(nodes, (n) => n.rid === "search_button" || /^Search$/i.test(n.desc))
  if (searchBtn) {
    await tapNode(searchBtn, "Search button")
    await sleep(600)
    await adb("shell", "input", "text", "Old%sOrder")
    await sleep(700)
    nodes = await snap("10-search-archived-old-order")
  }

  fs.writeFileSync(path.join(OUT, "timings.json"), JSON.stringify(timings, null, 2))
  fs.writeFileSync(path.join(OUT, "notes.json"), JSON.stringify(notes, null, 2))
  fs.writeFileSync(path.join(OUT, "ui-log.json"), JSON.stringify(uiLog, null, 2))
} finally {
  rec.kill("SIGINT")
  await sleep(1200)
  await adb("pull", "/sdcard/phone-r47-p2.mp4", path.join(OUT, "phone-r47-p2.mp4"))
}
