import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const PICS = path.join(OUT, "less-pics")
const APP = "dev.vibest.mobile"
const sleep = timers.setTimeout
fs.mkdirSync(PICS, { recursive: true })

const sh = (command, args, options = {}) =>
  new Promise((resolve) => {
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", timeout: 60_000, maxBuffer: 32 << 20, ...options },
      (error, stdout, stderr) =>
        resolve({ ok: error === null, code: error?.code ?? 0, stdout, stderr, out: `${stdout}${stderr}`.trim() }),
    )
  })

const adb = (...args) => sh("adb", args)
const say = (...words) => console.log(new Date().toISOString().slice(11, 19), words.join(" "))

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

const ensureApp = async () => {
  const nodes = await dumpUI()
  if (!nodes.some((n) => n.pkg === APP)) {
    say("app not in foreground, relaunching MainActivity")
    await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
    await sleep(2000)
    return dumpUI()
  }
  return nodes
}

const snapLog = []
const snap = async (stem) => {
  await sleep(700)
  const file = path.join(PICS, `${stem}.png`)
  await sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`])
  const nodes = await dumpUI()
  const labels = nodes
    .filter((n) => (n.text || n.desc || n.rid) && n.pkg === APP)
    .map((n) => ({
      text: n.text || undefined,
      desc: n.desc || undefined,
      id: n.rid || undefined,
      clickable: n.clickable || undefined,
      disabled: !n.enabled || undefined,
      bounds: n.bounds || undefined,
    }))
  snapLog.push({ stem, count: labels.length, labels })
  say(`snapped ${stem} (${labels.length} nodes)`)
  return nodes
}

const tapNode = async (n, label = "") => {
  if (!n?.bounds) return false
  const [x1, y1, x2, y2] = n.bounds
  const x = Math.round((x1 + x2) / 2)
  const y = Math.round((y1 + y2) / 2)
  say(`tap ${label || n.text || n.desc || n.rid} @ (${x},${y})`)
  await adb("shell", "input", "tap", String(x), String(y))
  await sleep(900)
  return true
}

const find = (nodes, pred) => nodes.find((n) => n.pkg === APP && n.bounds && pred(n))
const byText = (nodes, re) => find(nodes, (n) => re.test(n.text) || re.test(n.desc))
const byId = (nodes, re) => find(nodes, (n) => re.test(n.rid))

const goUp = async () => {
  const nodes = await ensureApp()
  const up = byText(nodes, /^(Navigate up|Close|Close sheet)$/i)
  if (up) {
    await tapNode(up, up.desc || up.text)
    return
  }
  await adb("shell", "input", "keyevent", "4")
  await sleep(700)
  await ensureApp()
}

const tapBottomTab = async (labelRx, name) => {
  let nodes = await ensureApp()
  let tab = find(nodes, (n) => n.clickable && n.bounds[1] > 2000 && labelRx.test(`${n.text} ${n.desc}`))
  if (!tab) {
    await goUp()
    nodes = await ensureApp()
    tab = find(nodes, (n) => n.clickable && n.bounds[1] > 2000 && labelRx.test(`${n.text} ${n.desc}`))
  }
  if (!tab) {
    say(`bottom tab ${name} not found`)
    return false
  }
  await tapNode(tab, `tab-${name}`)
  return true
}

const step = async (name, fn) => {
  try {
    say(`=== STEP ${name} ===`)
    await ensureApp()
    await fn()
  } catch (err) {
    say(`STEP FAILED [${name}]: ${err?.message || err}`)
    await snap(`stuck-${name}`).catch(() => {})
  }
}

const run = async () => {
  // Wait for paired home to load
  for (let i = 0; i < 40; i++) {
    const ns = await dumpUI()
    if (byId(ns, /^agent-/) || byText(ns, /Event Lead|Attention|Projects/i)) break
    await sleep(1000)
  }

  // 1. Attention tab + form
  await step("attention", async () => {
    if (await tapBottomTab(/Attention/i, "attention")) {
      const aNodes = await snap("03a-attention-list")
      const item = byText(aNodes, /weekend flyers|Which paper/i)
      if (item) {
        await tapNode(item, "attention-form-item")
        await snap("03b-attention-form")
        await goUp()
      }
    }
  })

  // 2. Projects -> shop -> Issues -> Issue detail + other tabs/rows
  await step("projects", async () => {
    if (await tapBottomTab(/Projects/i, "projects")) {
      const pNodes = await snap("04a-projects-list")
      const shop = find(pNodes, (n) => n.clickable && /shop/i.test(`${n.text} ${n.desc}`) && n.bounds[1] < 2000)
      if (shop) {
        await tapNode(shop, "project-shop")
        let sNodes = await snap("04b-project-shop")
        const issues = byText(sNodes, /^Issues/i)
        if (issues) {
          await tapNode(issues, "shop-issues")
          let iNodes = await snap("04c-issues-list")
          const first = find(iNodes, (n) => n.clickable && (n.rid.startsWith("issue-") || /Print counter flyers|Drop legacy/i.test(`${n.text} ${n.desc}`)))
          if (first) {
            await tapNode(first, "issue-detail")
            await snap("04d-issue-detail")
            await goUp()
          }
          await goUp()
        }
        await goUp()
      }
    }
  })

  // 3. Automation tab + pending + done
  await step("automation", async () => {
    if (await tapBottomTab(/Automation/i, "automation")) {
      let aNodes = await snap("05a-automation-list")
      const pending = byText(aNodes, /Saturday door sign/i)
      if (pending) {
        await tapNode(pending, "automation-pending")
        await snap("05b-automation-pending")
        await goUp()
      }
      aNodes = await dumpUI()
      const done = byText(aNodes, /Quick ink check/i)
      if (done) {
        await tapNode(done, "automation-done")
        await snap("05c-automation-done")
        await goUp()
      }
    }
  })

  // 4. Settings + every safe sub-row/dialog
  await step("settings", async () => {
    await tapBottomTab(/Agents/i, "agents")
    let nodes = await ensureApp()
    const gear = byText(nodes, /^Settings$/i)
    if (!gear) return
    await tapNode(gear, "settings-gear")
    let stNodes = await snap("06a-settings")
    const rows = stNodes.filter(
      (n) =>
        n.clickable &&
        n.bounds &&
        n.bounds[1] > 200 &&
        n.bounds[1] < 2250 &&
        !/disconnect|remove|delete|sign out|reset|try the demo|navigate up/i.test(`${n.text} ${n.desc}`),
    )
    const keys = []
    for (const r of rows) {
      const k = (r.text || r.desc || r.rid).slice(0, 40)
      if (k && !keys.includes(k) && keys.length < 6) keys.push(k)
    }
    say("settings rows:", JSON.stringify(keys))
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]
      stNodes = await ensureApp()
      const cur = find(stNodes, (n) => n.clickable && (n.text || n.desc || n.rid).slice(0, 40) === k && n.bounds[1] > 200)
      if (!cur) continue
      await tapNode(cur, `settings-${k}`)
      await snap(`06b-settings-${i + 1}`)
      const check = await dumpUI()
      if (!byText(check, /^Settings$/i)) {
        await goUp()
      }
    }
    await goUp()
  })

  // 5. Agent Chat + header buttons + Changes + '+' menu + '/' menu
  await step("agent-chat", async () => {
    await tapBottomTab(/Agents/i, "agents")
    let nodes = await ensureApp()
    const agent = byId(nodes, /^agent-/) || byText(nodes, /Event Lead/i)
    if (!agent) return
    await tapNode(agent, "open-agent")
    let cNodes = await snap("07a-agent-chat")

    // Check top-right header controls
    const headerBtns = cNodes.filter((n) => n.clickable && n.bounds && n.bounds[1] < 260 && n.bounds[0] > 500)
    say("chat header btns:", JSON.stringify(headerBtns.map((b) => ({ text: b.text, desc: b.desc, id: b.rid }))))
    for (let i = 0; i < Math.min(headerBtns.length, 3); i++) {
      cNodes = await ensureApp()
      const hb = cNodes.filter((n) => n.clickable && n.bounds && n.bounds[1] < 260 && n.bounds[0] > 500)[i]
      if (!hb) continue
      await tapNode(hb, `chat-header-${i + 1}`)
      await snap(`07b-chat-header-${i + 1}`)
      // Close popup/sheet if opened
      const check = await ensureApp()
      if (!byId(check, /^message$/)) await goUp()
      else await adb("shell", "input", "keyevent", "4")
      await sleep(400)
    }

    // Check Changes pill
    cNodes = await ensureApp()
    const changes = find(cNodes, (n) => n.clickable && /files?|Changes/i.test(`${n.text} ${n.desc}`) && n.bounds[1] < 1900)
    if (changes) {
      await tapNode(changes, "chat-changes")
      await snap("07c-chat-changes")
      await goUp()
    }

    // Check '+' add-files sheet
    cNodes = await ensureApp()
    const addFiles = byId(cNodes, /add-files/i)
    if (addFiles) {
      await tapNode(addFiles, "chat-add-files")
      await snap("07d-chat-add-files")
      await goUp()
    }

    // Check '/' slash menu
    cNodes = await ensureApp()
    const msg = byId(cNodes, /^message$/)
    if (msg) {
      await tapNode(msg, "chat-message")
      await adb("shell", "input", "text", "/")
      await snap("07e-chat-slash-menu")
      await adb("shell", "input", "keyevent", "67")
    }
  })

  // Write UI text inventory
  fs.writeFileSync(path.join(OUT, "phone-ui-texts.json"), JSON.stringify(snapLog, null, 2))
  const lines = []
  for (const s of snapLog) {
    lines.push(`\n=== ${s.stem} (${s.count} nodes) ===`)
    for (const l of s.labels) {
      const parts = []
      if (l.text) parts.push(`"${l.text.replaceAll("\n", " / ")}"`)
      if (l.desc && l.desc !== l.text) parts.push(`desc="${l.desc.replaceAll("\n", " / ")}"`)
      if (l.id) parts.push(`id=${l.id}`)
      if (l.clickable) parts.push("[click]")
      if (l.disabled) parts.push("[DISABLED]")
      lines.push("  " + parts.join(" "))
    }
  }
  fs.writeFileSync(path.join(OUT, "phone-ui-texts.txt"), lines.join("\n") + "\n")
  fs.writeFileSync(path.join(OUT, "phone-summary.json"), JSON.stringify({ screens: snapLog.map((s) => s.stem) }, null, 2))
  say("DONE:", JSON.stringify(snapLog.map((s) => s.stem)))
}

await run()
