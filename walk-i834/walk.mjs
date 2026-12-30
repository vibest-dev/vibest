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

const redact = (s) => String(s).replace(/link=[^\s"']+/g, "link=<REDACTED>")
const txt = (n) => `${n.text} ${n.desc}`.trim()
const findNode = (nodes, pred) => nodes.find((n) => n.pkg === APP && n.bounds && pred(n))
const center = (b) => [Math.round((b[0] + b[2]) / 2), Math.round((b[1] + b[3]) / 2)]

const uiLog = []

const snap = async (name) => {
  await sleep(500)
  const file = path.join(PICS, `${name}.png`)

  await sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`])
  const nodes = await dumpUI()

  uiLog.push({
    name,
    items: nodes
      .filter((n) => n.pkg === APP && (n.text || n.desc || n.rid))
      .map((n) => ({ text: redact(n.text), desc: redact(n.desc), rid: n.rid, bounds: n.bounds })),
  })
  say(`snap ${name}`)

  return nodes
}

const tapNode = async (node, label = "") => {
  if (!node?.bounds) {
    say(`MISSING ${label}`)

    return false
  }

  const [x, y] = center(node.bounds)

  say(`tap ${label} at ${x},${y}`)
  await adb("shell", "input", "tap", String(x), String(y))

  return true
}

const waitFor = async (pred, timeoutMs = 45_000, label = "condition") => {
  const start = Date.now()

  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    const found = findNode(nodes, pred)

    if (found) return { ok: true, node: found, nodes }

    await sleep(300)
  }

  say(`TIMEOUT ${label}`)

  return { ok: false, nodes: await dumpUI() }
}

const keyboardShown = async () => {
  const res = await adb("shell", "dumpsys", "input_method")

  return /mInputShown=true/.test(res.stdout)
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

try {
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo|code/i.test(txt(n)), 60_000, "Connect screen")

  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  const confirm = await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")

  await tapNode(confirm.node, "Connect confirm")

  const home = await waitFor((n) => n.rid === "fab" || /new agent/i.test(txt(n)), 45_000, "Home screen")

  await sleep(1000)
  const homeNodes = await snap("01-home")
  const fab = findNode(homeNodes, (n) => n.rid === "fab") ?? home.node

  await tapNode(fab, "New agent")
  await waitFor((n) => n.rid === "role", 25_000, "New agent screen")
  await sleep(600)

  if (await keyboardShown()) {
    await adb("shell", "input", "keyevent", "4")
    await sleep(500)
  }

  const ready = await waitFor((n) => n.rid === "role" && /general/i.test(txt(n)), 25_000, "Roles loaded")
  const newAgentNodes = await snap("02-new-agent")
  const roleRow = findNode(newAgentNodes, (n) => n.rid === "role") ?? ready.node

  await tapNode(roleRow, "Role")
  await waitFor((n) => /coordinator/i.test(txt(n)), 15_000, "Role sheet")
  await sleep(700)
  await snap("03-role-sheet")

  await adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
  await sleep(600)
  await snap("04-role-sheet-scrolled")
} finally {
  const lines = uiLog.flatMap(({ name, items }) => [
    `=== ${name} ===`,
    ...items.map(
      (i) => `${i.rid ? `[${i.rid}] ` : ""}${i.text}${i.desc ? ` (${i.desc})` : ""} ${JSON.stringify(i.bounds)}`,
    ),
    "",
  ])

  fs.writeFileSync(path.join(OUT, "ui-texts.txt"), lines.join("\n"))
}
