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
    const start = Date.now()
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", timeout: 60_000, maxBuffer: 32 << 20, ...options },
      (error, stdout, stderr) =>
        resolve({ ok: error === null, code: error?.code ?? 0, stdout, stderr, out: `${stdout}${stderr}`.trim(), ms: Date.now() - start }),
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
    const boundsStr = get("bounds")
    const bm = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(boundsStr)
    const bounds = bm ? [Number(bm[1]), Number(bm[2]), Number(bm[3]), Number(bm[4])] : null
    const text = get("text")
    const desc = get("content-desc")
    const rid = get("resource-id").replace(/^.*:id\//, "")
    const clickable = get("clickable") === "true"
    const enabled = get("enabled") !== "false"
    const cls = get("class").split(".").pop() || ""
    nodes.push({ text, desc, rid, clickable, enabled, cls, bounds })
  }
  return nodes
}

const dumpUI = async () => {
  await adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
  const res = await adb("shell", "cat", "/sdcard/ui.xml")
  return parseNodes(res.stdout)
}

const snapLog = []
const snap = async (stem) => {
  await sleep(600)
  const file = path.join(PICS, `${stem}.png`)
  await sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`])
  const nodes = await dumpUI()
  const labels = nodes
    .filter((n) => n.text || n.desc || n.rid)
    .map((n) => ({
      text: n.text || undefined,
      desc: n.desc || undefined,
      id: n.rid || undefined,
      clickable: n.clickable || undefined,
      disabled: !n.enabled || undefined,
      bounds: n.bounds || undefined,
    }))
  snapLog.push({ stem, count: labels.length, labels })
  say(`snapped ${stem} (${labels.length} labeled nodes)`)
  return nodes
}

const centerOf = (n) => {
  const [x1, y1, x2, y2] = n.bounds
  return [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)]
}

const tapNode = async (n, label = "") => {
  if (!n?.bounds) return false
  const [x, y] = centerOf(n)
  say(`tap ${label || n.text || n.desc || n.rid} @ (${x},${y})`)
  await adb("shell", "input", "tap", String(x), String(y))
  await sleep(900)
  return true
}

const find = (nodes, pred) => nodes.find((n) => n.bounds && pred(n))
const byText = (nodes, re) => find(nodes, (n) => re.test(n.text) || re.test(n.desc))
const byId = (nodes, re) => find(nodes, (n) => re.test(n.rid))
const back = async () => {
  await adb("shell", "input", "keyevent", "4")
  await sleep(700)
}
const step = async (name, fn) => {
  try {
    await fn()
  } catch (err) {
    say(`STEP FAILED [${name}]: ${err?.message || err}`)
    await snap(`stuck-${name}`).catch(() => {})
  }
}

const run = async () => {
  const summary = { steps: [] }

  // Wait for paired home to load
  let nodes = []
  for (let i = 0; i < 40; i++) {
    nodes = await dumpUI()
    if (byId(nodes, /^agent-/) || byText(nodes, /Event Lead|Attention|Projects|Settings/i)) break
    await sleep(1000)
  }

  // 1. Home screen
  await step("home", async () => {
    nodes = await snap("01-home")
    const search = byText(nodes, /search/i) || byId(nodes, /search/i)
    if (search) {
      await tapNode(search, "home-search")
      await snap("01b-home-search")
      await back()
      await back()
    }
  })

  // 2. New agent sheet & pickers
  await step("new-agent", async () => {
    nodes = await dumpUI()
    const newBtn = byId(nodes, /new-agent/i) || byText(nodes, /new agent|\+/i)
    if (newBtn) {
      await tapNode(newBtn, "new-agent")
      let sNodes = await snap("02a-new-agent-sheet")
      for (const [slug, rx] of [
        ["project", /shop|project/i],
        ["program", /pi|program|harness/i],
        ["role", /no role|role/i],
        ["model", /local|model/i],
      ]) {
        sNodes = await dumpUI()
        const target = find(sNodes, (n) => n.clickable && (rx.test(n.text) || rx.test(n.desc)) && n.bounds[1] > 200)
        if (target) {
          await tapNode(target, `picker-${slug}`)
          await snap(`02b-new-agent-${slug}`)
          await back()
        }
      }
      await back()
    }
  })

  // 3. Attention tab + item form
  await step("attention", async () => {
    nodes = await dumpUI()
    const tab = byText(nodes, /^Attention/i) || byId(nodes, /attention/i)
    if (tab) {
      await tapNode(tab, "tab-attention")
      let aNodes = await snap("03a-attention-list")
      const item = byText(aNodes, /weekend flyers|Which paper/i)
      if (item) {
        await tapNode(item, "attention-form-item")
        await snap("03b-attention-form")
        await back()
      }
    }
  })

  // 4. Projects -> shop -> Issues -> issue detail
  await step("projects-and-issues", async () => {
    nodes = await dumpUI()
    const tab = byText(nodes, /^Projects$/i) || byId(nodes, /projects/i)
    if (tab) {
      await tapNode(tab, "tab-projects")
      let pNodes = await snap("04a-projects-list")
      const shop = byText(pNodes, /shop/i)
      if (shop) {
        await tapNode(shop, "project-shop")
        let sNodes = await snap("04b-project-shop")
        const issues = byText(sNodes, /^Issues/i)
        if (issues) {
          await tapNode(issues, "shop-issues")
          let iNodes = await snap("04c-issues-list")
          const first = byText(iNodes, /Print counter flyers|Drop legacy/i) || byId(iNodes, /^issue-/)
          if (first) {
            await tapNode(first, "issue-detail")
            await snap("04d-issue-detail")
            await back()
          }
          await back()
        }
        await back()
      }
    }
  })

  // 5. Automation tab (if visible from Home/nav/More)
  await step("automation", async () => {
    nodes = await dumpUI()
    const tab = byText(nodes, /^Automation/i) || byId(nodes, /automation/i)
    if (tab) {
      await tapNode(tab, "tab-automation")
      let aNodes = await snap("05a-automation-list")
      const pending = byText(aNodes, /Saturday door sign/i)
      if (pending) {
        await tapNode(pending, "automation-pending")
        await snap("05b-automation-pending")
        await back()
      }
      aNodes = await dumpUI()
      const done = byText(aNodes, /Quick ink check/i)
      if (done) {
        await tapNode(done, "automation-done")
        await snap("05c-automation-done")
        await back()
      }
    }
  })

  // 6. Settings + Computer details
  await step("settings", async () => {
    nodes = await dumpUI()
    const tab = byText(nodes, /^Settings$/i) || byId(nodes, /settings/i)
    if (tab) {
      await tapNode(tab, "tab-settings")
      let stNodes = await snap("06a-settings")
      // Check any clickable rows inside settings (except Disconnect/Sign out/Exit destructive actions)
      const safeRows = stNodes.filter(
        (n) =>
          n.clickable &&
          n.bounds &&
          n.bounds[1] > 180 &&
          n.bounds[1] < 2100 &&
          !(/disconnect|remove|delete|sign out|reset|try the demo/i.test(`${n.text} ${n.desc}`)),
      )
      const seen = new Set()
      let idx = 0
      for (const row of safeRows) {
        const key = (row.text || row.desc || row.rid).slice(0, 40)
        if (!key || seen.has(key) || idx >= 5) continue
        seen.add(key)
        idx += 1
        stNodes = await dumpUI()
        const cur = find(stNodes, (n) => n.clickable && (n.text || n.desc || n.rid).slice(0, 40) === key)
        if (!cur) continue
        await tapNode(cur, `settings-${key}`)
        await snap(`06b-settings-${idx}`)
        // Only go back if we navigated away from Settings title
        const check = await dumpUI()
        if (!byText(check, /^Settings$/i)) await back()
      }
    }
  })

  // 7. Return Home -> open Agent Chat -> '/' menu -> '+' menu -> Changes -> Header menu
  await step("agent-chat", async () => {
    nodes = await dumpUI()
    const homeTab = byText(nodes, /^Home$|^Agents$/i) || byId(nodes, /home|agents/i)
    if (homeTab) await tapNode(homeTab, "tab-home")
    await sleep(600)
    nodes = await dumpUI()
    const agent = byId(nodes, /^agent-/) || byText(nodes, /Event Lead/i)
    if (!agent) return
    await tapNode(agent, "open-agent")
    let cNodes = await snap("07a-agent-chat")

    // Check top-right / header controls (skip Back!)
    const headerBtns = cNodes.filter(
      (n) => n.clickable && n.bounds && n.bounds[1] < 280 && n.bounds[0] > 450,
    )
    let hidx = 0
    for (const hb of headerBtns.slice(0, 3)) {
      hidx += 1
      await tapNode(hb, `chat-header-${hidx}`)
      await snap(`07b-chat-header-${hidx}`)
      await back()
    }

    // Check Changes pill if visible
    cNodes = await dumpUI()
    const changes = byText(cNodes, /file|Changes/i)
    if (changes) {
      await tapNode(changes, "chat-changes")
      await snap("07c-chat-changes")
      await back()
    }

    // Check '+' add-files sheet
    cNodes = await dumpUI()
    const addFiles = byId(cNodes, /add-files/i)
    if (addFiles) {
      await tapNode(addFiles, "chat-add-files")
      await snap("07d-chat-add-files")
      await back()
    }

    // Check '/' slash menu
    cNodes = await dumpUI()
    const msg = byId(cNodes, /^message$/)
    if (msg) {
      await tapNode(msg, "chat-message")
      await adb("shell", "input", "text", "/")
      await snap("07e-chat-slash-menu")
      await adb("shell", "input", "keyevent", "67")
      await adb("shell", "input", "keyevent", "4")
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
  summary.screens = snapLog.map((s) => s.stem)
  fs.writeFileSync(path.join(OUT, "phone-summary.json"), JSON.stringify(summary, null, 2))
  say("DONE:", JSON.stringify(summary))
}

await run()
