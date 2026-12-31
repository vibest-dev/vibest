// Round 47 Android phone + terminal walk on origin/main over live iroh: Lines 14 & 21.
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
    const found = findNode(nodes, pred)
    if (found) return { ok: true, node: found, nodes, ms: Date.now() - start }
    await sleep(300)
  }
  say(`TIMEOUT waiting for: ${label}`)
  return { ok: false, nodes: await dumpUI(), ms: Date.now() - start }
}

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

const ids = JSON.parse(fs.readFileSync("/tmp/r47-ids.json", "utf8"))
const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

const rec = childProcess.spawn("adb", ["shell", "screenrecord", "--bit-rate", "1600000", "--time-limit", "178", "/sdcard/phone-r47.mp4"], {
  stdio: "ignore",
})

try {
  // 1. Launch and pair over live iroh
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo|code/i.test(txt(n)), 60_000, "Connect screen")
  const tPair = Date.now()
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  let nodes = await dumpUI()
  await tapNode(findNode(nodes, (n) => n.rid === "connect-go"), "Connect confirm")
  await waitFor((n) => /Catalog Lead|Care Guide/i.test(txt(n)), 45_000, "Agents home")
  timings.pair_ms = Date.now() - tPair
  await sleep(1000)
  nodes = await snap("01-home-paired")

  // =========================================================================
  // LINE 14: Changes on phone (whole spring-catalog branch + folding + helper worktree)
  // =========================================================================
  const leadRow = findNode(nodes, (n) => /Catalog Lead/i.test(txt(n)) && n.bounds[1] > 200)
  await tapNode(leadRow, "Open Catalog Lead")
  await sleep(1200)
  nodes = await snap("02-lead-chat")

  // Try opening Changes via N files > pill or Info -> Changes
  const filesBtn = findNode(nodes, (n) => /\d+\s+files?/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (filesBtn) {
    const tCh = Date.now()
    await tapNode(filesBtn, "Files pill")
    await sleep(1400)
    timings.open_changes_ms = Date.now() - tCh
    nodes = await snap("03-changes-top")
  } else {
    note("changes_pill_missing_in_chat", true)
    const infoBtn = findNode(nodes, (n) => /info|details|more/i.test(txt(n)) && n.bounds[1] < 320)
    if (infoBtn) {
      await tapNode(infoBtn, "Info")
      await sleep(800)
      nodes = await snap("02b-lead-info")
      const chRow = findNode(nodes, (n) => /changes/i.test(txt(n)))
      if (chRow) {
        const tCh = Date.now()
        await tapNode(chRow, "Info -> Changes")
        await sleep(1400)
        timings.open_changes_ms = Date.now() - tCh
        nodes = await snap("03-changes-top")
      }
    }
  }

  // Fold the first file row in Changes if visible
  const firstFileHdr = findNode(nodes, (n) => /(README\.md|catalog\.md|check\.sh|delivery\.md|notes\.txt|prices\.json|server\.mjs)/i.test(txt(n)) && n.bounds[1] > 250 && n.bounds[1] < 1200)
  if (firstFileHdr) {
    const tFold = Date.now()
    await tapNode(firstFileHdr, `Fold ${txt(firstFileHdr)}`)
    await sleep(600)
    timings.fold_file_ms = Date.now() - tFold
    nodes = await snap("03b-changes-folded")
  }

  // Scroll through Changes to inspect all committed + staged + unstaged files
  await adb("shell", "input", "swipe", "540", "1750", "540", "500", "320")
  await sleep(700)
  nodes = await snap("03c-changes-scrolled-1")
  await adb("shell", "input", "swipe", "540", "1750", "540", "500", "320")
  await sleep(700)
  nodes = await snap("03d-changes-scrolled-2")
  nodes = await navUp(nodes)

  // Check Catalog Lead Info sheet for any Stop / Put away / Archive actions (Line 21)
  const infoBtn2 = findNode(nodes, (n) => /info|details/i.test(txt(n)) && n.bounds[1] < 320)
  if (infoBtn2) {
    await tapNode(infoBtn2, "Lead Info")
    await sleep(800)
    nodes = await snap("04-lead-info-sheet")
    nodes = await navUp(nodes)
  }
  nodes = await navUp(nodes)

  // Open Price Checker (worktree helper) and inspect its Changes
  nodes = await dumpUI()
  let checkerRow = findNode(nodes, (n) => /Price Checker/i.test(txt(n)) && n.bounds[1] > 200)
  if (!checkerRow) {
    // Expand or scroll Home or open via Projects -> shop
    await adb("shell", "input", "swipe", "540", "1500", "540", "700", "300")
    await sleep(600)
    nodes = await dumpUI()
    checkerRow = findNode(nodes, (n) => /Price Checker/i.test(txt(n)) && n.bounds[1] > 200)
  }
  if (checkerRow) {
    await tapNode(checkerRow, "Open Price Checker")
    await sleep(1100)
    nodes = await snap("05-checker-chat")
    const cFiles = findNode(nodes, (n) => /\d+\s+files?/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
    if (cFiles) {
      await tapNode(cFiles, "Checker Changes")
      await sleep(1200)
      nodes = await snap("05b-checker-changes")
      nodes = await navUp(nodes)
    } else {
      const cInfo = findNode(nodes, (n) => /info|details/i.test(txt(n)) && n.bounds[1] < 320)
      if (cInfo) {
        await tapNode(cInfo, "Checker Info")
        await sleep(700)
        nodes = await dumpUI()
        const cCh = findNode(nodes, (n) => /changes/i.test(txt(n)))
        if (cCh) {
          await tapNode(cCh, "Checker Info -> Changes")
          await sleep(1200)
          nodes = await snap("05b-checker-changes")
          nodes = await navUp(nodes)
        }
        nodes = await navUp(nodes)
      }
    }
    nodes = await navUp(nodes)
  }

  // =========================================================================
  // LINE 21: Put it away, and bring it back (Earlier, stop/archive check, resume)
  // =========================================================================
  // Scroll Home to inspect Earlier section (Seed Counter stopped, Old Order archived?)
  nodes = await tapTab(await dumpUI(), "Agents")
  await sleep(600)
  nodes = await snap("06-home-top")
  await adb("shell", "input", "swipe", "540", "1700", "540", "600", "300")
  await sleep(600)
  nodes = await snap("06b-home-scrolled")

  // Long-press Catalog Lead row on Home to see if any context menu (archive/stop) opens
  await adb("shell", "input", "swipe", "540", "600", "540", "1700", "300")
  await sleep(600)
  nodes = await dumpUI()
  const leadHome = findNode(nodes, (n) => /Catalog Lead/i.test(txt(n)) && n.bounds[1] > 200)
  if (leadHome) {
    const [lx, ly] = center(leadHome.bounds)
    await adb("shell", "input", "swipe", String(lx), String(ly), String(lx), String(ly), "850")
    await sleep(600)
    nodes = await snap("06c-home-longpress")
  }

  // Open Projects -> shop to inspect open vs Earlier (stopped vs archived)
  nodes = await tapTab(await dumpUI(), "Projects")
  await sleep(800)
  nodes = await snap("07-projects-list")
  const shopRow = findNode(nodes, (n) => /\bshop\b/i.test(txt(n)) && n.bounds[1] > 200 && n.bounds[1] < 2000)
  if (shopRow) {
    await tapNode(shopRow, "Open shop project")
    await sleep(900)
    nodes = await snap("07b-project-shop-top")
    await adb("shell", "input", "swipe", "540", "1700", "540", "600", "300")
    await sleep(600)
    nodes = await snap("07c-project-shop-scrolled")
  }

  // Find stopped "Seed Counter" (either on project shop or Home) and open it to resume!
  let seedRow = findNode(nodes, (n) => /Seed Counter/i.test(txt(n)) && n.bounds[1] > 200)
  if (!seedRow) {
    nodes = await tapTab(await dumpUI(), "Agents")
    await adb("shell", "input", "swipe", "540", "1700", "540", "600", "300")
    await sleep(600)
    nodes = await dumpUI()
    seedRow = findNode(nodes, (n) => /Seed Counter/i.test(txt(n)) && n.bounds[1] > 200)
  }
  if (seedRow) {
    const tOpenStopped = Date.now()
    await tapNode(seedRow, "Open stopped Seed Counter")
    await sleep(1200)
    timings.open_stopped_ms = Date.now() - tOpenStopped
    nodes = await snap("08-stopped-seed-chat")

    // Type a follow-up message to bring Seed Counter back!
    const input = findNode(nodes, (n) => n.cls.includes("EditText") || /message|reply|ask/i.test(txt(n)))
    if (input) {
      await tapNode(input, "Chat input")
      await sleep(400)
      await adb("shell", "input", "text", "Double%scheck%sSungold%stomato%sseed%sprice")
      await sleep(500)
      nodes = await dumpUI()
      const sendBtn = findNode(nodes, (n) => /^send$/i.test(txt(n)) || n.rid === "send")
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
    note("seed_counter_not_found_on_phone", true)
  }

  // Archive Price Checker in terminal (verifying unsaved worktree-draft.txt rescue!) & verify phone updates live
  const tArch = Date.now()
  const archRes = await vcmd(["archive", ids.checker], SHOP)
  timings.terminal_archive_ms = Date.now() - tArch
  const refsRes = await sh("git", ["for-each-ref", "refs/vibest"], { cwd: SHOP })
  fs.writeFileSync(
    path.join(OUT, "terminal-archive-rescue.txt"),
    `=== vibest archive ${ids.checker} (exit=${archRes.code}) ===\n${archRes.out}\n\n=== git for-each-ref refs/vibest ===\n${refsRes.out}\n`,
  )
  note("terminal_archive_exit", archRes.code)
  note("rescue_refs", refsRes.out)

  await sleep(1800)
  nodes = await tapTab(await dumpUI(), "Agents")
  await sleep(800)
  nodes = await snap("09-home-after-terminal-archive")

  // Search for archived "Old Order" and "Price Checker" on Home
  const searchBox = findNode(nodes, (n) => n.cls.includes("EditText") || /search/i.test(txt(n)))
  if (searchBox) {
    await tapNode(searchBox, "Search agents")
    await sleep(400)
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
  await adb("pull", "/sdcard/phone-r47.mp4", path.join(OUT, "phone-r47.mp4"))
}
