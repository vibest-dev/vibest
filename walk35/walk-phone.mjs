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

const waitUntilGone = async (pred, timeoutMs = 30_000, label = "gone") => {
  const start = Date.now()

  while (Date.now() - start < timeoutMs) {
    const nodes = await dumpUI()

    if (!findNode(nodes, pred)) return { ok: true, nodes, ms: Date.now() - start }
    await sleep(300)
  }

  say(`TIMEOUT waiting gone for ${label} after ${timeoutMs}ms`)

  return { ok: false, nodes: await dumpUI(), ms: Date.now() - start }
}

const typeText = async (s) => {
  await adb("shell", "input", "text", s.replaceAll(" ", "%s"))
}

const back = async () => {
  say("key BACK")
  await adb("shell", "input", "keyevent", "4")
  await sleep(750)
}

const navUp = async (nodes) => {
  const up = findNode(nodes, (n) => hasExact(n, /^Navigate up$/i))

  if (up) {
    await tapNode(up, "Navigate up")
    await sleep(750)

    return await dumpUI()
  }

  await back()

  return await dumpUI()
}

const setNetwork = async (on) => {
  const mode = on ? "enable" : "disable"

  await adb("shell", "svc", "wifi", mode)
  await adb("shell", "svc", "data", mode)
}

const waitAndroidNetUp = async (timeoutMs = 45_000) => {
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

  if (!tab) {
    say(`WARNING: tab ${tabName} not found`)

    return nodes
  }

  await tapNode(tab, `${tabName} tab`)
  await sleep(850)

  return await dumpUI()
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
    await sleep(1800)
    nodes = await dumpUI()
    let fileNode = findAny(nodes, (n) => n.text.includes(filename) || n.desc.includes(filename))

    if (!fileNode) {
      const imgsChip = findAny(nodes, (n) => /^Images$/i.test(n.text.trim()))

      if (imgsChip) {
        await tapNode(imgsChip, "Images chip")
        await sleep(1200)
        nodes = await dumpUI()
        fileNode = findAny(nodes, (n) => n.text.includes(filename) || n.desc.includes(filename))
      }
    }

    if (fileNode) {
      await tapNode(fileNode, `Select ${filename}`)
      await sleep(1300)
    } else {
      say(`WARNING: ${filename} not found in picker`)
      await back()
    }
  }

  return await dumpUI()
}

const phoneLink = fs.readFileSync(path.join(OUT, "invite-secret.txt"), "utf8").trim()

await adb("shell", "cmd", "uimode", "night", "no")

for (const name of ["chalkboard-wide.png", "allergen-card.png"]) {
  await adb("push", path.join(PHOTOS, name), `/sdcard/Pictures/${name}`)
  await adb("push", path.join(PHOTOS, name), `/sdcard/Download/${name}`)
  await adb(
    "shell",
    "am",
    "broadcast",
    "-a",
    "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
    "-d",
    `file:///sdcard/Pictures/${name}`,
  )
  await adb(
    "shell",
    "am",
    "broadcast",
    "-a",
    "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
    "-d",
    `file:///sdcard/Download/${name}`,
  )
}

await sleep(2000)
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

  say("=== POINT 1 (F214): New agent Model sheet with soft keyboard ===")
  nodes = await tapTab(nodes, "Projects")
  const bakeryRow = findNode(nodes, (n) => /\bbakery\b/i.test(txt(n)) && n.bounds[1] > 180 && n.bounds[1] < 1900)

  if (bakeryRow) {
    await tapNode(bakeryRow, "bakery project")
    await sleep(900)
    nodes = await dumpUI()
    const issuesTab = findNode(nodes, (n) => hasExact(n, /^Issues$/i))

    if (issuesTab) {
      await tapNode(issuesTab, "Issues tab")
      await sleep(900)
      nodes = await dumpUI()
      const issue2 = findNode(nodes, (n) => n.rid === "issue-2" || /I-2|allergen sign/i.test(txt(n)))

      if (issue2) {
        await tapNode(issue2, "Open I-2")
        await sleep(900)
        nodes = await dumpUI()
        const startOnIssue = findNode(nodes, (n) => n.rid === "start-on-issue" || /Start an agent/i.test(txt(n)))

        if (startOnIssue) {
          await tapNode(startOnIssue, "Start an agent on I-2")
          await sleep(1800)
          nodes = await snap("01a-p1-new-agent-keyboard", true)
          const modelRow = findNode(nodes, (n) => n.rid === "model" || /^Model/i.test(txt(n)))

          if (modelRow) {
            await tapNode(modelRow, "Tap Model row while keyboard is up")
            await sleep(1500)
            nodes = await snap("01b-p1-model-sheet", true)
            const localFast = findNode(nodes, (n) => /Local Fast/i.test(txt(n)))
            const kbVisible = nodes.some((n) => /inputmethod|gboard|latin/i.test(n.pkg))

            note("p1_local_fast_found", localFast?.bounds ?? null)
            note("p1_keyboard_visible_after_model_tap", kbVisible)
            await back()
            await sleep(500)
          }

          nodes = await navUp(await dumpUI())
        }

        nodes = await navUp(await dumpUI())
      }

      const agentsTab = findNode(nodes, (n) => hasExact(n, /^Agents$/i))

      if (agentsTab) {
        await tapNode(agentsTab, "Agents tab in bakery")
        await sleep(800)
        nodes = await dumpUI()
      }
    }
  }

  say("=== POINT 4 (F216): Offline notice within ~2s and disabled New agent ===")
  nodes = await snap("04a-p4-online-project")
  const tOff = Date.now()

  await setNetwork(false)
  let offlineMs = null

  while (Date.now() - tOff < 2200) {
    const cur = await dumpUI()

    if (offlineMs === null && findNode(cur, (n) => /no internet connection/i.test(txt(n)))) {
      offlineMs = Date.now() - tOff
    }

    if (Date.now() - tOff >= 2000) break
    await sleep(200)
  }

  nodes = await snap("04b-p4-offline-2s-project")
  if (offlineMs === null && findNode(nodes, (n) => /no internet connection/i.test(txt(n)))) {
    offlineMs = Date.now() - tOff
  }

  const fabProj = findNode(nodes, (n) => n.rid === "fab" || /New agent/i.test(txt(n)))

  note("p4_offline_notice_ms", offlineMs)
  note("p4_project_banner_at_2s", nodes.filter((n) => /internet|offline|connecting|reached/i.test(txt(n))).map(txt))
  note("p4_project_fab_enabled", fabProj?.enabled ?? null)

  nodes = await navUp(nodes)
  nodes = await tapTab(nodes, "Agents")
  await sleep(600)
  nodes = await snap("04c-p4-offline-home")
  const fabHome = findNode(nodes, (n) => n.rid === "fab" || /New agent/i.test(txt(n)))

  note("p4_home_fab_enabled", fabHome?.enabled ?? null)

  await setNetwork(true)
  timings.reconnect_net_up_ms = await waitAndroidNetUp(30_000)
  await waitUntilGone((n) => /no internet|offline|last seen|does not answer|connecting/i.test(txt(n)), 45_000, "online")
  await sleep(900)
  nodes = await dumpUI()

  say("=== POINT 2 & 3 (F215): Photos uncropped, no duplicate read, draft photo persists ===")
  const leadRow = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))

  if (leadRow) {
    await tapNode(leadRow, "Open Vibest/bakery")
    await sleep(900)
    nodes = await dumpUI()

    nodes = await attachFile(nodes, "chalkboard-wide.png")
    const mi1 = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")

    if (mi1) {
      await tapNode(mi1, "Composer wide photo")
      await sleep(300)
      await typeText("Check chalkboard photo and add Gate 4 to menu.md")
      await sleep(400)
      await back()
      await sleep(400)
    }

    nodes = await dumpUI()
    const send1 = findNode(nodes, (n) => n.rid === "send-or-stop")

    if (send1 && send1.enabled) {
      await tapNode(send1, "Send wide chalkboard")
      await waitFor((n) => /I saw the photo and updated menu\.md/i.test(txt(n)), 30_000, "Wide chalkboard reply")
      await sleep(1000)
      nodes = await snap("02a-p2-wide-sent-chat")
      note("p3_wide_image_nodes", nodes.filter((n) => /chalkboard-wide/i.test(txt(n))).length)
    }

    const miRead = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")

    if (miRead) {
      await tapNode(miRead, "Composer read sign.png")
      await sleep(300)
      await typeText("Read sign.png and tell me what it says")
      await sleep(400)
      await back()
      await sleep(400)
    }

    nodes = await dumpUI()
    const sendRead = findNode(nodes, (n) => n.rid === "send-or-stop")

    if (sendRead && sendRead.enabled) {
      await tapNode(sendRead, "Send read sign.png")
      await waitFor((n) => /Saturday Chalkboard, pickup at Gate 4/i.test(txt(n)), 30_000, "sign.png reply")
      await sleep(1000)
      nodes = await snap("02b-p2-read-strip-chat")
    }

    nodes = await attachFile(nodes, "allergen-card.png")
    const mi2 = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")

    if (mi2) {
      await tapNode(mi2, "Composer portrait photo")
      await sleep(300)
      await typeText("Check this allergen card")
      await sleep(400)
      await back()
      await sleep(400)
    }

    nodes = await dumpUI()
    const send2 = findNode(nodes, (n) => n.rid === "send-or-stop")

    if (send2 && send2.enabled) {
      await tapNode(send2, "Send portrait allergen card")
      await waitFor((n) => /I saw the photo and updated allergens\.md/i.test(txt(n)), 30_000, "Allergen reply")
      await sleep(1000)
      nodes = await snap("02c-p2-portrait-sent-chat")
      note("p3_portrait_image_nodes", nodes.filter((n) => /allergen-card/i.test(txt(n))).length)
    }

    nodes = await attachFile(nodes, "chalkboard-wide.png")
    const miDraft = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")

    if (miDraft) {
      await tapNode(miDraft, "Composer draft before force-stop")
      await sleep(300)
      await typeText("Remember to lock the back door before 17:00")
      await sleep(500)
      await back()
      await sleep(400)
    }

    nodes = await snap("02d-p2-draft-before-kill")

    await adb("shell", "am", "force-stop", APP)
    await sleep(1000)
    await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
    await waitFor((n) => /Vibest\/bakery/i.test(txt(n)), 45_000, "Home after force-stop")
    await sleep(900)
    nodes = await dumpUI()
    const leadAfterKill = findNode(nodes, (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)))

    if (leadAfterKill) {
      await tapNode(leadAfterKill, "Reopen Vibest/bakery after force-stop")
      await sleep(1500)
      nodes = await snap("02e-p2-draft-after-relaunch")
      note(
        "p2_draft_text_kept",
        nodes.some((n) => /lock the back door/i.test(n.text)),
      )
      note(
        "p2_draft_photo_kept",
        nodes.some((n) => /chalkboard-wide/i.test(txt(n))),
      )

      say("=== REVIEW #1: Draft photo after Edit while agent works + force-stop ===")
      const remDraft = findNode(nodes, (n) => /Remove chalkboard-wide/i.test(txt(n)))

      if (remDraft) {
        await tapNode(remDraft, "Remove previous draft photo")
        await sleep(500)
        nodes = await dumpUI()
      }

      const sendDraft = findNode(nodes, (n) => n.rid === "send-or-stop")

      if (sendDraft && sendDraft.enabled) {
        await tapNode(sendDraft, "Send previous draft text to clear composer")
        await waitFor((n) => /Noted, we will lock the back door/i.test(txt(n)), 25_000, "Clear draft reply")
        await sleep(800)
      }

      const leadId = fs.readFileSync("/tmp/bakery-lead", "utf8").trim()

      await sh("vibest", ["send", leadId, "--", "Count the oven trays slowly"])
      await waitFor((n) => /Working/i.test(txt(n)), 15_000, "Agent working for Edit test")
      nodes = await dumpUI()
      nodes = await attachFile(nodes, "allergen-card.png")
      const miEdit = findNode(nodes, (n) => n.rid === "message" || n.cls === "android.widget.EditText")

      if (miEdit) {
        await tapNode(miEdit, "Composer queued message with photo")
        await sleep(300)
        await typeText("Hold this card until after the tray count")
        await sleep(400)
        await back()
        await sleep(400)
      }

      nodes = await dumpUI()
      const sendQueued = findNode(nodes, (n) => n.rid === "send-or-stop")

      if (sendQueued && sendQueued.enabled) {
        await tapNode(sendQueued, "Queue message with photo while working")
        await waitFor((n) => /Edit the waiting message/i.test(txt(n)), 12_000, "Waiting message Edit button")
        nodes = await dumpUI()
        const editBtn = findNode(nodes, (n) => /Edit the waiting message/i.test(txt(n)))

        if (editBtn) {
          await tapNode(editBtn, "Take waiting message back with Edit")
          await sleep(1500)
          nodes = await snap("02f-p2-after-edit-before-kill")
        }
      }

      await adb("shell", "am", "force-stop", APP)
      await sleep(1000)
      await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
      await waitFor((n) => /Vibest\/bakery/i.test(txt(n)), 45_000, "Home after Edit force-stop")
      await sleep(900)
      nodes = await dumpUI()
      const leadAfterEditKill = findNode(
        nodes,
        (n) => n.rid === "agent-Vibest/bakery" || /Vibest\/bakery/i.test(txt(n)),
      )

      if (leadAfterEditKill) {
        await tapNode(leadAfterEditKill, "Reopen Vibest/bakery after Edit force-stop")
        await sleep(1500)
        nodes = await snap("02g-p2-edit-draft-after-relaunch")
        note(
          "p2_edit_draft_text_kept",
          nodes.some((n) => /Hold this card/i.test(n.text)),
        )
        note(
          "p2_edit_draft_photo_kept",
          nodes.some((n) => /allergen-card/i.test(txt(n))),
        )
      }

      await waitFor((n) => /Counted 6 oven trays/i.test(txt(n)), 45_000, "Slow turn finished").catch(() => {})
      await sleep(800)

      say("=== POINT 5 (F218): Model line across restart + agent names on stopped open questions + Computer screen ===")
      await snap("05a-p5-chat-before-restart")
      const srvRes = await sh("vibest", ["server", "restart", "--yes"])

      fs.writeFileSync(path.join(OUT, "server-restart.txt"), `exit=${srvRes.code}\n${srvRes.out}\n`)
      await sleep(6000)
      nodes = await snap("05b-p5-chat-after-restart")
      note(
        "p5_model_kept_after_restart",
        nodes.some((n) => /Local/i.test(txt(n))),
      )
      note(
        "p5_model_clickable_after_restart",
        nodes.some((n) => n.rid === "settings"),
      )

      nodes = await navUp(nodes)
      await sleep(1500)
      nodes = await snap("05c-p5-home-after-restart")

      await adb("shell", "am", "force-stop", APP)
      await sleep(1000)
      await adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`)
      await waitFor(
        (n) => /pickup cutoff|oat milk|bakery/i.test(txt(n)),
        45_000,
        "Home after server restart + force-stop",
      )
      await sleep(2000)
      nodes = await snap("05d-p5-home-cold-relaunch")
      note(
        "p5_menu_name_shown",
        nodes.some((n) => hasExact(n, /^Menu$/i)),
      )
      note(
        "p5_pantry_name_shown",
        nodes.some((n) => hasExact(n, /^Pantry$/i)),
      )

      const settingsBtn = findNode(nodes, (n) => /Settings/i.test(txt(n)))

      if (settingsBtn) {
        await tapNode(settingsBtn, "Open Settings after server restart")
        await sleep(1200)
        nodes = await dumpUI()
        const compRow = findNode(nodes, (n) => /Connected/i.test(txt(n)))

        if (compRow) {
          await tapNode(compRow, "Open computer detail after server restart")
          await sleep(1500)
          nodes = await snap("05e-p5-computer-after-restart")
          note(
            "p5_computer_says_no_agents",
            nodes.some((n) => /No agents here yet/i.test(txt(n))),
          )
        }
      }
    }
  }
} finally {
  await setNetwork(true).catch(() => {})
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
