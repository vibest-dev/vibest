import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import timers from "node:timers/promises"

const ROOT = process.cwd()
const OUT = process.env.OUT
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

const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !["CI", "GITHUB_ACTIONS", "GITHUB_TOKEN", "VIBEST_SESSION_ID", "VIBEST_PROJECT_ID"].includes(k),
  ),
)

const vibestEnv = (homeDir) => ({
  ...cleanEnv,
  VIBEST_HOME: homeDir,
  PATH: `${path.join(ROOT, "packages/cli/dist")}:${cleanEnv.PATH ?? ""}`,
  NO_PROXY: "127.0.0.1,localhost",
  no_proxy: "127.0.0.1,localhost",
})

const vcmd = async (homeDir, args, cwd) => {
  const res = await sh("vibest", args, { env: vibestEnv(homeDir), cwd, timeout: 60_000 })

  say(`vibest[${path.basename(homeDir)}] ${args.join(" ")} -> code=${res.code}`)
  if (!res.ok) throw new Error(`vibest ${args.join(" ")} failed (${res.code}): ${res.out}`)

  return res
}

const initRepo = async (dir, remoteUrl) => {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  await sh("git", ["init", "-q", "-b", "main"], { cwd: dir })
  await sh("git", ["config", "user.name", "Mateo"], { cwd: dir })
  await sh("git", ["config", "user.email", "mateo@example.com"], { cwd: dir })
  fs.writeFileSync(path.join(dir, "README.md"), `# ${path.basename(dir)}\n`)
  await sh("git", ["add", "."], { cwd: dir })
  await sh("git", ["commit", "-qm", "Initial"], { cwd: dir })
  if (remoteUrl) await sh("git", ["remote", "add", "origin", remoteUrl], { cwd: dir })
}

const DESK = {
  home: "/tmp/vibest-desk",
  id: "11111111-1111-4111-8111-111111111111",
  name: "Desk",
  rides: "/tmp/repos/desk/rides",
  shop: "/tmp/repos/desk/shop",
}

const WORKSHOP = {
  home: "/tmp/vibest-workshop",
  id: "22222222-2222-4222-8222-222222222222",
  name: "Workshop",
  bikes: "/tmp/repos/workshop/bikes",
  shop: "/tmp/repos/workshop/shop",
}

const setupComputer = async (computer) => {
  fs.rmSync(computer.home, { recursive: true, force: true })
  fs.mkdirSync(computer.home, { recursive: true })
  fs.writeFileSync(
    path.join(computer.home, "identity.json"),
    `${JSON.stringify({ id: computer.id, name: computer.name, machine_id: null })}\n`,
    { mode: 0o600 },
  )
}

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
  if (!node?.bounds) throw new Error(`Missing node for tap: ${label}`)
  const [x, y] = center(node.bounds)

  say(`tap ${label || node.text || node.desc || node.rid} at ${x},${y} bounds=${JSON.stringify(node.bounds)}`)
  await adb("shell", "input", "tap", String(x), String(y))
}

const back = async () => {
  await adb("shell", "input", "keyevent", "4")
  await sleep(700)
}

const waitFor = async (pred, timeoutMs = 30_000, label = "condition") => {
  const start = Date.now()

  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    const hit = findNode(nodes, pred)

    if (hit) return { hit, nodes, ms: Date.now() - start }
    await sleep(350)
  }
  say(`TIMEOUT waiting for ${label} after ${timeoutMs}ms`)

  return { hit: null, nodes: await dumpUI(), ms: Date.now() - start }
}

const setNetwork = async (on) => {
  const mode = on ? "enable" : "disable"

  await adb("shell", "svc", "wifi", mode)
  await adb("shell", "svc", "data", mode)
}

const waitAndroidNetUp = async (timeoutMs = 30_000) => {
  const start = Date.now()

  while (Date.now() - start < timeoutMs) {
    const r = await adb("shell", "dumpsys", "connectivity")

    if (!/Active default network: none/.test(r.out)) return Date.now() - start
    await sleep(250)
  }

  return null
}

const tapTab = async (nodes, tabName) => {
  const re = new RegExp(`^${tabName}(,|$)`, "i")

  const tab =
    findNode(nodes, (n) => re.test(n.desc.trim()) && n.bounds[1] > 2050) ??
    findNode(nodes, (n) => hasExact(n, new RegExp(`^${tabName}$`, "i")) && n.bounds[1] > 2050)

  if (!tab) throw new Error(`Missing tab: ${tabName}`)
  await tapNode(tab, `${tabName} tab`)
  await sleep(800)

  return await dumpUI()
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
}

const inviteUrl = async (homeDir, cwd) => {
  const res = await vcmd(homeDir, ["api", "environment.invite"], cwd)
  const data = JSON.parse(res.stdout)
  const url = data.url ?? data.data?.url

  assert(typeof url === "string" && url.startsWith("vibest://connect?link="), `Bad invite response from ${homeDir}`)
  say(`Minted invite for ${path.basename(homeDir)} (${url.length} chars)`)

  return url
}

const rowText = (nodes, row) => {
  if (!row?.bounds) return ""
  const [x1, y1, x2, y2] = row.bounds

  return nodes
    .filter((n) => n.pkg === APP && n.bounds && (n.text || n.desc))
    .filter((n) => {
      const [cx, cy] = center(n.bounds)

      return cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2
    })
    .map(txt)
    .join(" | ")
}

const rowNodes = (nodes) =>
  nodes
    .filter(
      (n) =>
        n.pkg === APP &&
        n.bounds &&
        (n.rid.startsWith("project-") || /bikes|rides|shop|offline|need|last seen|internet|answer/i.test(txt(n))),
    )
    .map((n) => ({ rid: n.rid, text: n.text, desc: n.desc, bounds: n.bounds }))

const runPass = async (tag, apkPath) => {
  say(`=== PASS ${tag}: ${apkPath} ===`)
  await setNetwork(true)
  await waitAndroidNetUp(30_000)

  await vcmd(DESK.home, ["server", "start"], DESK.rides)
  await vcmd(WORKSHOP.home, ["server", "start"], WORKSHOP.bikes)

  const deskUrl = await inviteUrl(DESK.home, DESK.rides)
  const workshopUrl = await inviteUrl(WORKSHOP.home, WORKSHOP.bikes)

  await adb("install", "-r", apkPath)
  await adb("shell", "pm", "clear", APP)
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, `${tag} Connect screen`)

  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${deskUrl}'`, APP)
  const cfDesk = await waitFor((n) => n.rid === "connect-go", 25_000, `${tag} Desk connect-go`)

  assert(cfDesk.hit !== null, `${tag}: Desk connect-go missing`)
  await tapNode(cfDesk.hit, `${tag} Connect Desk`)
  const deskHome = await waitFor((n) => /trailhead/i.test(txt(n)), 45_000, `${tag} Desk paired`)

  assert(deskHome.hit !== null, `${tag}: Desk did not pair`)

  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${workshopUrl}'`, APP)
  const cfWs = await waitFor((n) => n.rid === "connect-go", 25_000, `${tag} Workshop connect-go`)

  assert(cfWs.hit !== null, `${tag}: Workshop connect-go missing`)
  await tapNode(cfWs.hit, `${tag} Connect Workshop`)
  const wsHome = await waitFor((n) => /brake clinic/i.test(txt(n)), 45_000, `${tag} Workshop paired`)

  assert(wsHome.hit !== null, `${tag}: Workshop did not pair`)
  await sleep(800)

  let nodes = await tapTab(wsHome.nodes, "Projects")

  const loaded = await waitFor((n) => /2 need you/i.test(txt(n)), 25_000, `${tag} Projects online loaded`)

  assert(loaded.hit !== null, `${tag}: Projects did not load 2 need you`)
  await sleep(800)
  nodes = await snap(`${tag}-online`)
  note(`${tag}_online`, rowNodes(nodes))

  await vcmd(WORKSHOP.home, ["server", "stop"], WORKSHOP.bikes)
  await sleep(1000)

  nodes = await tapTab(nodes, "Agents")
  const settingsBtn = findNode(nodes, (n) => /^Settings$/i.test(txt(n)))

  assert(settingsBtn !== null, `${tag}: Settings header button missing on Agents`)
  await tapNode(settingsBtn, `${tag} Open Settings`)
  const offSettings = await waitFor(
    (n) => /Workshop.*Offline|Offline.*Workshop/i.test(txt(n)),
    65_000,
    `${tag} Workshop Offline in Settings`,
  )

  note(`${tag}_settings_wait_ms`, offSettings.ms)
  if (!offSettings.hit) {
    await snap(`${tag}-settings-timeout`)
    throw new Error(`${tag}: Workshop never reached Offline in Settings`)
  }
  await back()
  nodes = await dumpUI()
  nodes = await tapTab(nodes, "Projects")
  await sleep(1200)
  nodes = await snap(`${tag}-one-away`)
  note(`${tag}_one_away`, rowNodes(nodes))

  if (tag === "after-fix") {
    const bikesRow = findNode(nodes, (n) => n.rid === "project-bikes")
    const ridesRow = findNode(nodes, (n) => n.rid === "project-rides")
    const shopRow = findNode(nodes, (n) => n.rid === "project-shop")
    const bikesText = rowText(nodes, bikesRow)
    const ridesText = rowText(nodes, ridesRow)
    const shopText = rowText(nodes, shopRow)
    const banner = findNode(nodes, (n) => /does not answer|no internet|Showing what was last seen/i.test(txt(n)))

    note("after_fix_one_away_rows", { bikesText, ridesText, shopText })
    assert(banner === undefined, "after-fix one-away: expected no StaleBanner when Desk still answers")
    assert(/Workshop \(offline\)/.test(bikesText), `after-fix one-away: bikes missing Workshop (offline): ${bikesText}`)
    assert(/2 need you/.test(bikesText), `after-fix one-away: bikes missing 2 need you: ${bikesText}`)
    assert(
      /\bDesk\b/.test(ridesText) && !/Desk \(offline\)/.test(ridesText),
      `after-fix one-away: rides wrong: ${ridesText}`,
    )
    assert(
      /Workshop \(offline\)/.test(shopText) && /\bDesk\b/.test(shopText) && !/Desk \(offline\)/.test(shopText),
      `after-fix one-away: shop mixed subtitle wrong: ${shopText}`,
    )
    assert(
      bikesRow.bounds[1] < ridesRow.bounds[1] && ridesRow.bounds[1] < shopRow.bounds[1],
      "after-fix one-away: order changed",
    )
  }

  await setNetwork(false)
  const phoneOff = await waitFor(
    (n) => /no internet|does not answer|is offline/i.test(txt(n)),
    45_000,
    `${tag} Phone offline banner on Projects`,
  )

  note(`${tag}_phone_offline_wait_ms`, phoneOff.ms)
  await sleep(1500)
  nodes = await snap(`${tag}-phone-offline`)
  note(`${tag}_phone_offline`, rowNodes(nodes))

  if (tag === "after-fix") {
    const banners = nodes.filter((n) => n.pkg === APP && /Showing what was last seen/i.test(n.text))
    const bikesRow = findNode(nodes, (n) => n.rid === "project-bikes")
    const ridesRow = findNode(nodes, (n) => n.rid === "project-rides")
    const shopRow = findNode(nodes, (n) => n.rid === "project-shop")
    const bikesText = rowText(nodes, bikesRow)
    const ridesText = rowText(nodes, ridesRow)
    const shopText = rowText(nodes, shopRow)

    note("after_fix_phone_offline_rows", { banners: banners.length, bikesText, ridesText, shopText })
    assert(banners.length === 1, `after-fix phone-offline: expected 1 StaleBanner, found ${banners.length}`)
    assert(/Workshop \(offline\)/.test(bikesText), `after-fix phone-offline: bikes wrong: ${bikesText}`)
    assert(/Desk \(offline\)/.test(ridesText), `after-fix phone-offline: rides wrong: ${ridesText}`)
    assert(
      /Desk \(offline\)/.test(shopText) && /Workshop \(offline\)/.test(shopText),
      `after-fix phone-offline: shop missing both offline markers: ${shopText}`,
    )
  }

  await setNetwork(true)
  await waitAndroidNetUp(30_000)
}

await adb("logcat", "-c")

try {
  await setupComputer(DESK)
  await setupComputer(WORKSHOP)
  await initRepo(DESK.rides)
  await initRepo(DESK.shop, "https://github.com/acme/shop.git")
  await initRepo(WORKSHOP.bikes)
  await initRepo(WORKSHOP.shop, "https://github.com/acme/shop.git")

  await vcmd(DESK.home, ["server", "start"], DESK.rides)
  await vcmd(DESK.home, ["project", "add"], DESK.rides)
  await vcmd(DESK.home, ["attention", "open", "Confirm Sunday trailhead meeting time"], DESK.rides)
  await vcmd(DESK.home, ["project", "add"], DESK.shop)

  await vcmd(WORKSHOP.home, ["server", "start"], WORKSHOP.bikes)
  await vcmd(WORKSHOP.home, ["project", "add"], WORKSHOP.bikes)
  await vcmd(WORKSHOP.home, ["attention", "open", "Approve Saturday brake clinic cutoff"], WORKSHOP.bikes)
  await vcmd(WORKSHOP.home, ["attention", "open", "Check spare floor pump gauge"], WORKSHOP.bikes)
  await vcmd(WORKSHOP.home, ["project", "add"], WORKSHOP.shop)
  await vcmd(WORKSHOP.home, ["attention", "open", "Restock 28mm inner tubes"], WORKSHOP.shop)

  await runPass("before-main", process.env.APK_MAIN)
  await runPass("before-prev", process.env.APK_PREV)
  await runPass("after-fix", process.env.APK_AFTER)

  const lc = await adb("logcat", "-d", "-v", "time")

  fs.writeFileSync(path.join(OUT, "logcat.txt"), redact(lc.stdout))
  const errs = lc.stdout
    .split("\n")
    .filter((line) => /FATAL EXCEPTION|ReactNativeJS.*Error|Unhandled.*Rejection/i.test(line))

  note("logcat_error_count", errs.length)
  assert(errs.length === 0, `Unexpected logcat errors: ${errs.slice(0, 5).join(" | ")}`)
} finally {
  await setNetwork(true).catch(() => {})
  await sh("vibest", ["server", "stop"], { env: vibestEnv(DESK.home), cwd: DESK.rides }).catch(() => {})
  await sh("vibest", ["server", "stop"], { env: vibestEnv(WORKSHOP.home), cwd: WORKSHOP.bikes }).catch(() => {})
  fs.writeFileSync(path.join(OUT, "ui-log.json"), JSON.stringify(uiLog, null, 2))
  fs.writeFileSync(path.join(OUT, "notes.json"), JSON.stringify(notes, null, 2))
}
