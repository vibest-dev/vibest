import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const APK = process.env.APK
const LABEL = process.env.LABEL ?? "walk"
const PICS = path.join(OUT, "pics")
const PHOTOS = path.join(OUT, "photos")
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
const say = (...words) => console.log(new Date().toISOString().slice(11, 19), `[${LABEL}]`, ...words)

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
  await adb("shell", "rm", "-f", "/data/local/tmp/ui.xml")
  await adb("shell", "uiautomator", "dump", "/data/local/tmp/ui.xml")
  const res = await adb("shell", "cat", "/data/local/tmp/ui.xml")

  return parseNodes(res.stdout)
}

const redact = (s) =>
  String(s)
    .replace(/link=[^\s"']+/g, "link=<REDACTED>")
    .replace(/vbi1_\S+/g, "vbi1_<REDACTED>")

const txt = (n) => `${n.text} ${n.desc}`.trim()
const hasExact = (n, re) => re.test(n.text.trim()) || re.test(n.desc.trim())

const textsOf = (nodes, allPkgs = false) =>
  nodes
    .filter((n) => (allPkgs || n.pkg === APP) && (n.text || n.desc || n.rid))
    .map((n) => ({
      pkg: n.pkg,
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

const snap = async (name, allPkgs = false) => {
  await sleep(450)
  const file = path.join(PICS, `${name}.png`)

  await sh("sh", ["-c", `adb exec-out screencap -p > '${file}'`])
  const nodes = await dumpUI()

  uiLog.push({ name, items: textsOf(nodes, allPkgs) })
  say(`snap ${name} (${nodes.filter((n) => allPkgs || n.pkg === APP).length} nodes)`)

  return nodes
}

const findNode = (nodes, pred) => nodes.find((n) => n.pkg === APP && n.bounds && pred(n))
const findAny = (nodes, pred) => nodes.find((n) => n.bounds && pred(n))
const center = (b) => [Math.round((b[0] + b[2]) / 2), Math.round((b[1] + b[3]) / 2)]

const tapNode = async (node, label = "") => {
  if (!node?.bounds) throw new Error(`Missing node for tap: ${label}`)
  const [x, y] = center(node.bounds)

  say(`tap ${label || node.text || node.desc || node.rid} at ${x},${y}`)
  await adb("shell", "input", "tap", String(x), String(y))
}

const waitFor = async (pred, timeoutMs = 30_000, label = "condition", allPkgs = false) => {
  const start = Date.now()

  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()
    const hit = allPkgs ? findAny(nodes, pred) : findNode(nodes, pred)

    if (hit) return { hit, nodes, ms: Date.now() - start }
    await sleep(300)
  }

  say(`TIMEOUT waiting for ${label} after ${timeoutMs}ms`)

  return { hit: null, nodes: await dumpUI(), ms: Date.now() - start }
}

const typeText = async (s) => {
  await adb("shell", "input", "text", s.replaceAll(" ", "%s"))
}

const back = async () => {
  say("key BACK")
  await adb("shell", "input", "keyevent", "4")
  await sleep(750)
}

const attachFile = async (nodes, filename) => {
  const addBtn =
    findNode(nodes, (n) => n.rid === "add-files") ?? findNode(nodes, (n) => /add photos|attach/i.test(txt(n)))

  if (!addBtn) return await dumpUI()
  await tapNode(addBtn, "Attach (+)")
  await sleep(800)
  nodes = await dumpUI()
  const filesBtn = findNode(nodes, (n) => /choose files/i.test(txt(n)))

  if (filesBtn) {
    await tapNode(filesBtn, "Choose files")
    await sleep(2200)
    nodes = await dumpUI()
    let fileNode = findAny(nodes, (n) => n.text.includes(filename) || n.desc.includes(filename))

    if (!fileNode) {
      const imgsChip = findAny(nodes, (n) => /^Images$/i.test(n.text.trim()))

      if (imgsChip) {
        await tapNode(imgsChip, "Images chip")
        await sleep(1500)
        nodes = await dumpUI()
        fileNode = findAny(nodes, (n) => n.text.includes(filename) || n.desc.includes(filename))
      }
    }

    if (!fileNode) {
      const rootsBtn = findAny(nodes, (n) => /Show roots/i.test(txt(n)))

      if (rootsBtn) {
        await tapNode(rootsBtn, "Show roots")
        await sleep(1000)
        nodes = await dumpUI()
        const dl = findAny(nodes, (n) => /^Downloads$/i.test(n.text.trim()))

        if (dl) {
          await tapNode(dl, "Downloads root")
          await sleep(1200)
          nodes = await dumpUI()
          fileNode = findAny(nodes, (n) => n.text.includes(filename) || n.desc.includes(filename))
        }
      }
    }

    if (fileNode) {
      await tapNode(fileNode, `Select ${filename}`)
      await sleep(1500)
    } else {
      say(`WARNING: ${filename} not found in picker`)
      await back()
    }
  }

  return await dumpUI()
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

await adb("shell", "cmd", "uimode", "night", "no")

for (const name of ["allergen-card.png"]) {
  for (const dir of ["Download", "Pictures"]) {
    await adb("push", path.join(PHOTOS, name), `/sdcard/${dir}/${name}`)
    await adb(
      "shell",
      "content",
      "call",
      "--uri",
      "content://media/external/file",
      "--method",
      "scan_file",
      "--arg",
      `/sdcard/${dir}/${name}`,
    )
    await adb(
      "shell",
      "am",
      "broadcast",
      "-a",
      "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
      "-d",
      `file:///sdcard/${dir}/${name}`,
    )
  }
}

await sleep(6000)
await adb("install", "-r", APK)
await adb("shell", "pm", "clear", APP)

try {
  await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
  await waitFor((n) => /connect|scan|demo/i.test(txt(n)), 60_000, "Connect screen")
  await adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${phoneLink}'`, APP)
  await waitFor((n) => n.rid === "connect-go", 25_000, "Connect confirm")
  let nodes = await dumpUI()

  await tapNode(
    findNode(nodes, (n) => n.rid === "connect-go"),
    "Connect confirm",
  )
  await waitFor((n) => /pickup cutoff|oat milk|Vibest\/bakery/i.test(txt(n)), 45_000, "Agents home")
  await sleep(1000)
  nodes = await dumpUI()

  say("=== REVIEW #1: Queue photo while working, Edit back, force-stop and relaunch ===")
  const leadRow = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))

  if (leadRow) {
    await tapNode(leadRow, "Open Vibest/bakery")
    await sleep(1200)
    nodes = await dumpUI()

    for (let attempt = 0; attempt < 3; attempt++) {
      nodes = await attachFile(nodes, "allergen-card.png")
      if (nodes.some((n) => /Remove allergen-card/i.test(txt(n)))) break
      await sleep(3000)
      nodes = await dumpUI()
    }
    const miEdit = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")

    if (miEdit) {
      await tapNode(miEdit, "Composer queued message with photo")
      await sleep(300)
      await typeText("Hold this card")
      await sleep(400)
      await back()
      await sleep(400)
    }

    nodes = await dumpUI()
    const sendQueued = findNode(nodes, (n) => n.rid === "send-or-stop")
    const leadId = fs.readFileSync("/tmp/bakery-lead", "utf8").trim()

    await sh("vibest", ["send", leadId, "--", "Count the oven trays slowly"])
    await sleep(3500)

    if (sendQueued) {
      await tapNode(sendQueued, "Queue message with photo while working")
      await sleep(2500)
      await sh("sh", ["-c", `adb exec-out screencap -p > '${path.join(PICS, "02e-p2-queued-while-working.png")}'`])
      say("tap Edit waiting message at 646,1991")
      await adb("shell", "input", "tap", "646", "1991")
      await sleep(2500)
      await sh("sh", ["-c", `adb exec-out screencap -p > '${path.join(PICS, "02f-p2-after-edit-before-kill.png")}'`])
    }

    await adb("shell", "am", "force-stop", APP)
    await sleep(12000)
    await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
    await waitFor((n) => /Vibest\/bakery/i.test(txt(n)), 45_000, "Home after Edit force-stop")
    await sleep(1200)
    nodes = await dumpUI()
    const leadAfterEditKill = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))

    if (leadAfterEditKill) {
      await tapNode(leadAfterEditKill, "Reopen Vibest/bakery after Edit force-stop")
      await sleep(2000)
      nodes = await snap("02g-p2-edit-draft-after-relaunch")
      note(
        "p2_edit_draft_text_kept",
        nodes.some(
          (n) => (n.rid === "message" || n.cls === "android.widget.EditText") && /Hold this card/i.test(n.text),
        ),
      )
      note(
        "p2_edit_draft_photo_kept",
        nodes.some((n) => /Remove allergen-card/i.test(txt(n))),
      )
    }
  }
} finally {
  fs.writeFileSync(path.join(OUT, "phone-timings.json"), JSON.stringify(timings, null, 2) + "\n")
  fs.writeFileSync(path.join(OUT, "phone-notes.json"), JSON.stringify(notes, null, 2) + "\n")
  fs.writeFileSync(
    path.join(OUT, "phone-ui-texts.txt"),
    uiLog
      .map(
        (s) =>
          `=== ${s.name} ===\n` +
          s.items
            .map(
              (i) =>
                `${i.rid ? `[${i.rid}] ` : ""}${i.text || ""}${i.desc ? ` (desc: ${i.desc})` : ""}${i.enabled === false ? " [disabled]" : ""}`,
            )
            .join("\n"),
      )
      .join("\n\n") + "\n",
  )
  say("Walk finished.", JSON.stringify(timings))
}
