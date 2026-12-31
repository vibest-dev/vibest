import fs from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const work = "/private/tmp/dg/walk/work"
const sock = "/tmp/walk.sock"
const appBundle = path.join(root, "packages/desktop/target/bundle/Vibest.app")

type Node = {
  role?: string
  key?: string
  name?: string
  value?: string
  states?: Array<string>
  bounds?: Array<number>
  children?: Array<Node>
}

type Win = {
  layer: number
  x: number
  y: number
  w: number
  h: number
  alpha: number
}

type StatusItem = {
  kind: string
  x: number
  y: number
  w: number
  h: number
}

const run = async (argv: Array<string>, cwd = root) => {
  const p = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]

  if ((await p.exited) !== 0) {
    throw new Error(`${argv.join(" ").slice(0, 200)}: ${stderr.slice(0, 800)}${stdout.slice(0, 300)}`)
  }

  return stdout
}

const act = (...args: Array<string | number>) => run(["act", ...args.map(String)])

const inspect = (action: string, ...args: Array<string>) =>
  run(["rune", "inspect", action, "--socket", sock, ...args], work)

const nodes = async () => {
  const all: Array<Node> = []

  const walk = (n: Node) => {
    all.push(n)
    n.children?.forEach(walk)
  }

  walk(JSON.parse(await inspect("tree", "--compact")).tree.accessibility)

  return all
}

const send = async (...events: Array<object>) => {
  await inspect("input", "--compact", JSON.stringify(events))
  await Bun.sleep(400)
}

const tap = (key: string) => send({ type: "tap", key })
const KEY = { enter: 36, escape: 53, h: 4 }

const execName = (
  await run(["/usr/libexec/PlistBuddy", "-c", "Print :CFBundleExecutable", path.join(appBundle, "Contents/Info.plist")])
).trim()

const appBin = path.join(appBundle, "Contents/MacOS", execName)
const screen = (await act("screen")).trim().split(" ").map(Number)
const screenW = screen[2] ?? 1440
const screenH = screen[3] ?? 900

const clampRect = (x: number, y: number, w: number, h: number): [number, number, number, number] => {
  const rx = Math.max(0, Math.min(Math.round(x), screenW - 1))
  const ry = Math.max(0, Math.min(Math.round(y), screenH - 1))
  const rw = Math.max(1, Math.min(Math.round(w), screenW - rx))
  const rh = Math.max(1, Math.min(Math.round(h), screenH - ry))

  return [rx, ry, rw, rh]
}

const parseWindows = async (pid: number): Promise<Array<Win>> => {
  const raw = (await act("windows", pid)).trim()

  if (!raw) return []

  return raw.split("\n").map((line) => {
    const [layer = -1, x = 0, y = 0, w = 0, h = 0, alpha = 1] = line.split(" ").map(Number)

    return { layer, x, y, w, h, alpha }
  })
}

const isOverlay = (w: Win) => w.layer > 25 && w.w >= 200 && w.h >= 40 && w.alpha > 0
const isMainWindow = (w: Win) => w.layer === 0 && w.w >= 200 && w.h >= 200 && w.alpha > 0

const go = async (theme: string): Promise<number> => {
  let bad = 0
  const dir = path.join(out, theme)
  await fs.mkdir(dir, { recursive: true })
  await fs.rm(sock, { force: true })

  await run([
    "osascript",
    "-e",
    `tell application "System Events" to tell appearance preferences to set dark mode to ${theme === "dark" ? "true" : "false"}`,
  ]).catch(() => {})
  await Bun.sleep(600)

  const log = (...words: Array<string>) => {
    console.log(theme, ...words)

    return fs.appendFile(path.join(dir, "log.txt"), words.join(" ") + "\n")
  }

  let count = 0

  const shotRect = async (name: string, rect: [number, number, number, number]) => {
    const file = `${String(++count).padStart(2, "0")}-${name}.png`
    const dest = path.join(dir, file)
    await run(["screencapture", "-x", "-R", rect.join(","), dest])

    return dest
  }

  const linesOf = async (file: string, rect: [number, number, number, number]) => {
    const raw = (await act("words", file)).trim()

    if (!raw) return []

    return raw.split("\n").map((line) => {
      const [x, y, ...words] = line.split(" ")

      return [rect[0] + Number(x) * rect[2], rect[1] + Number(y) * rect[3], words.join(" ")] as const
    })
  }

  const diffRegion = clampRect(screenW - 440, 0, 240, 28)
  const baselineBar = path.join(dir, "baseline-bar.png")
  await run(["screencapture", "-x", "-R", diffRegion.join(","), baselineBar])

  const probeStatusItem = async (pid: number): Promise<StatusItem | undefined> => {
    const raw = (await act("status", pid)).trim()

    if (raw) {
      const [kind = "ax", x = 0, y = 0, w = 0, h = 0] = raw.split(" ")

      return { kind, x: Number(x), y: Number(y), w: Number(w), h: Number(h) }
    }

    const tmpBar = path.join(dir, "probe-bar.png")
    await run(["screencapture", "-x", "-R", diffRegion.join(","), tmpBar])
    const diff = (await act("diffbar", baselineBar, tmpBar, ...diffRegion)).trim()
    await fs.rm(tmpBar, { force: true })

    if (!diff) return undefined

    const [kind = "diff", x = 0, y = 0, w = 0, h = 0] = diff.split(" ")

    return { kind, x: Number(x), y: Number(y), w: Number(w), h: Number(h) }
  }

  const waitStatus = async (pid: number, what: string, seconds = 15): Promise<StatusItem> => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
      const found = await probeStatusItem(pid)

      if (found) return found

      if (Date.now() > end) {
        const barWins = await act("bar-windows").catch(() => "")
        throw new Error(`not found: ${what}; bar-windows=${barWins.trim()}`)
      }
    }
  }

  const waitStatusGone = async (pid: number, what: string, seconds = 10) => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
      const found = await probeStatusItem(pid)

      if (!found) return

      if (Date.now() > end) {
        throw new Error(`still present: ${what}; item=${JSON.stringify(found)}`)
      }
    }
  }

  const waitWin = async (pid: number, pred: (w: Win) => boolean, what: string, seconds = 15): Promise<Win> => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(200)) {
      const found = (await parseWindows(pid)).find(pred)

      if (found) return found

      if (Date.now() > end) {
        const all = await parseWindows(pid)
        throw new Error(`not found: ${what}; windows=${JSON.stringify(all)}`)
      }
    }
  }

  const waitWinGone = async (pid: number, pred: (w: Win) => boolean, what: string, seconds = 10) => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(200)) {
      const found = (await parseWindows(pid)).find(pred)

      if (!found) return

      if (Date.now() > end) {
        const all = await parseWindows(pid)
        throw new Error(`still present: ${what}; windows=${JSON.stringify(all)}`)
      }
    }
  }

  const findNode = async (pred: (n: Node) => boolean, what: string, seconds = 15) => {
    for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
      const found = (await nodes()).find(pred)

      if (found !== undefined) return found

      if (Date.now() > end) throw new Error(`node not found: ${what}`)
    }
  }

  const openAsk = async (repo: string, summary: string) => {
    await run([
      "bash",
      "-c",
      `. ${work}/env.sh; cd ${work}/repos/${repo}; vibest attention open ${JSON.stringify(summary)}`,
    ])
  }

  const openPanelFromIcon = async (pid: number, name: string) => {
    const icon = await waitStatus(pid, `status bar icon before ${name}`)
    await act("click", icon.x + icon.w / 2, icon.y + icon.h / 2)
    const panel = await waitWin(pid, isOverlay, `overlay panel for ${name}`)
    await Bun.sleep(450)
    const rect = clampRect(panel.x - 24, 0, panel.w + 48, panel.y + panel.h + 24)
    const file = await shotRect(name, rect)
    const ocrLines = await linesOf(file, rect)

    return { icon, panel, rect, file, ocrLines }
  }

  const step = async (name: string, what: () => Promise<string>) => {
    try {
      const said = await what()
      await log("ok  ", name, said)
    } catch (error) {
      bad++
      await log("FAIL", name, String(error))
      await shotRect(`fail-${name.replaceAll(" ", "-")}`, [0, 0, screenW, screenH]).catch(() => {})
    }
  }

  const slot = Bun.spawn(["bun", "acceptance/walk/walk.ts", "walk"], {
    cwd: root,
    stdout: Bun.file(path.join(dir, "slot.log")),
    stderr: Bun.file(path.join(dir, "slot-errors.log")),
  })

  let client: Bun.Subprocess | undefined

  try {
    for (let i = 0; !(await fs.readFile(path.join(dir, "slot.log"), "utf8").catch(() => "")).includes("ready"); i++) {
      if (i > 240 || slot.exitCode !== null)
        throw new Error(await fs.readFile(path.join(dir, "slot-errors.log"), "utf8"))
      await Bun.sleep(500)
    }

    await log("screen", JSON.stringify(screen), "appBin", appBin)

    client = Bun.spawn(
      [
        "env",
        "-i",
        "bash",
        "-c",
        `. ${work}/env.sh; cd ${work}; exec "${appBin}" --inspect-socket ${sock} --size 1280x820 --theme ${theme}`,
      ],
      { stdout: Bun.file(path.join(dir, "client.log")), stderr: Bun.file(path.join(dir, "client-errors.log")) },
    )

    const pid = client.pid

    for (let i = 0; ; i++) {
      if (
        await nodes().then(
          (all) => all.some((n) => n.key === "input"),
          () => false,
        )
      )
        break

      if (i > 120) {
        throw new Error(
          "no start page: " + (await fs.readFile(path.join(dir, "client-errors.log"), "utf8")).slice(-800),
        )
      }

      await Bun.sleep(500)
    }

    await log("windows-start", JSON.stringify(await parseWindows(pid)))
    await log("bar-windows", (await act("bar-windows")).trim().replaceAll("\n", " ; "))

    let iconEmpty: StatusItem = { kind: "none", x: 0, y: 0, w: 0, h: 0 }

    await step("icon without number", async () => {
      iconEmpty = await waitStatus(pid, "status bar icon")
      const barRect = clampRect(screenW - 380, 0, 380, 44)
      await shotRect("icon-without-number", barRect)

      return `icon=${JSON.stringify(iconEmpty)}`
    })

    await step("empty panel open and escape closes", async () => {
      const { panel, ocrLines } = await openPanelFromIcon(pid, "panel-empty")
      const ocr = ocrLines.map(([, , text]) => text).join(" | ")

      if (!/Waiting for you/i.test(ocr) || !/Nothing waits for you/i.test(ocr)) {
        throw new Error(`empty panel OCR unexpected: ${ocr}`)
      }

      await act("key", KEY.escape)
      await waitWinGone(pid, isOverlay, "empty panel after Escape")

      return `panel=${JSON.stringify(panel)} ocr=${ocr}`
    })

    let iconWithNum: StatusItem = iconEmpty

    await step("icon with number 3", async () => {
      await openAsk("website", "Which colour for the header?")
      await Bun.sleep(1100)
      await openAsk("vibest", "Delete the two old backups?")
      await Bun.sleep(1100)
      await openAsk("vibest", "Menu bar icon: build it as drawn?")

      for (const end = Date.now() + 15_000; ; await Bun.sleep(250)) {
        const current = await probeStatusItem(pid)

        if (current && current.w > iconEmpty.w + 3) {
          iconWithNum = current
          break
        }

        if (Date.now() > end) {
          throw new Error(
            `icon did not widen with count: empty=${JSON.stringify(iconEmpty)} now=${JSON.stringify(current)}`,
          )
        }
      }

      const barRect = clampRect(screenW - 380, 0, 380, 44)
      const file = await shotRect("icon-with-number", barRect)
      const ocr = (await linesOf(file, barRect)).map(([, , text]) => text).join(" | ")

      return `icon=${JSON.stringify(iconWithNum)} ocr=${ocr}`
    })

    await step("panel open, right-aligned, and third row mouse click opens Attention", async () => {
      const { icon, panel, ocrLines } = await openPanelFromIcon(pid, "panel-three-open")
      const ocr = ocrLines.map(([, , text]) => text).join(" | ")

      const yFirst = ocrLines.find(([, , text]) => /Menu bar icon/i.test(text))?.[1]
      const ySecond = ocrLines.find(([, , text]) => /Delete the two old backups/i.test(text))?.[1]
      const third = ocrLines.find(([, , text]) => /Which colour for the header/i.test(text))

      if (yFirst === undefined || ySecond === undefined || third === undefined) {
        throw new Error(`panel OCR missing expected rows: ${ocr}`)
      }

      if (!(yFirst < ySecond && ySecond < third[1])) {
        throw new Error(`panel rows not newest first: y=${yFirst},${ySecond},${third[1]}`)
      }

      const cardRight = panel.x + panel.w - 16
      const iconRight = icon.x + icon.w
      const rightDiff = Math.abs(cardRight - iconRight)
      const tolerance = icon.kind === "diff" ? 18 : 10

      if (rightDiff > tolerance) {
        throw new Error(`panel right edge ${cardRight} misaligned with icon right ${iconRight} (diff=${rightDiff})`)
      }

      await act("click", third[0], third[1])
      await waitWinGone(pid, isOverlay, "panel after clicking third row")
      await Bun.sleep(500)

      const shown = await findNode(
        (n) => /Which colour for the header/i.test(n.name ?? n.value ?? ""),
        "Which colour for the header in Attention",
      )

      const mainWin = await waitWin(pid, isMainWindow, "main window after third row click")
      await shotRect("after-third-row-click", clampRect(mainWin.x, mainWin.y, mainWin.w, mainWin.h))

      return `panel=${JSON.stringify(panel)} rightDiff=${rightDiff.toFixed(1)} (${icon.kind}) node=${shown.name ?? shown.value}`
    })

    await step("seven questions, close/reopen, fifth row mouse click brings hidden window front", async () => {
      await openAsk("vibest", "Question four: keep the shortcut?")
      await Bun.sleep(1100)
      await openAsk("website", "Question five: publish release notes?")
      await Bun.sleep(1100)
      await openAsk("vibest", "Question six: ship dark theme first?")
      await Bun.sleep(1100)
      await openAsk("website", "Question seven: update landing copy?")
      await Bun.sleep(800)

      const firstOpen = await openPanelFromIcon(pid, "panel-seven-open")
      const firstOcr = firstOpen.ocrLines.map(([, , text]) => text).join(" | ")

      if (!/Show all 7/i.test(firstOcr)) {
        throw new Error(`seven-row panel missing Show all 7: ${firstOcr}`)
      }

      await act("click", firstOpen.icon.x + firstOpen.icon.w / 2, firstOpen.icon.y + firstOpen.icon.h / 2)
      await waitWinGone(pid, isOverlay, "panel after second press on icon")

      const outsideOpen = await openPanelFromIcon(pid, "panel-seven-reopen-outside")
      await act("click", Math.max(40, outsideOpen.panel.x - 60), outsideOpen.panel.y + 60)
      await waitWinGone(pid, isOverlay, "panel after outside click")

      const mainWin = await waitWin(pid, isMainWindow, "main window before hide")
      await act("click", mainWin.x + mainWin.w / 2, mainWin.y + 40)
      await Bun.sleep(250)
      await act("key", KEY.h, "cmd")
      await waitWinGone(pid, isMainWindow, "main window after Cmd+H")
      await Bun.sleep(300)

      const hiddenOpen = await openPanelFromIcon(pid, "panel-seven-while-hidden")
      const fifth = hiddenOpen.ocrLines.find(([, , text]) => /Menu bar icon/i.test(text))

      if (!fifth) {
        throw new Error(`could not locate fifth row in OCR: ${JSON.stringify(hiddenOpen.ocrLines)}`)
      }

      await act("click", fifth[0], fifth[1])
      await waitWinGone(pid, isOverlay, "panel after fifth row click")
      const reopened = await waitWin(pid, isMainWindow, "reopened main window")
      await Bun.sleep(600)

      const shown = await findNode(
        (n) => /Menu bar icon: build it as drawn/i.test(n.name ?? n.value ?? ""),
        "Menu bar icon: build it as drawn in Attention",
      )

      await shotRect("after-fifth-row-click", clampRect(reopened.x, reopened.y, reopened.w, reopened.h))

      return `reopened=${JSON.stringify(reopened)} node=${shown.name ?? shown.value}`
    })

    await step("close/reopen panel and mouse click Show all 7 opens Attention", async () => {
      await tap("settings")
      await findNode((n) => n.key === "settings-alerts", "settings-alerts while on Settings")

      const closedOnce = await openPanelFromIcon(pid, "panel-before-close")
      await act("key", KEY.escape)
      await waitWinGone(pid, isOverlay, "panel after Escape before Show all")

      const reopened = await openPanelFromIcon(pid, "panel-before-show-all")
      const showAll = reopened.ocrLines.find(([, , text]) => /Show all 7/i.test(text))

      if (!showAll) {
        throw new Error(`could not locate Show all 7 in OCR: ${JSON.stringify(reopened.ocrLines)}`)
      }

      await act("click", showAll[0], showAll[1])
      await waitWinGone(pid, isOverlay, "panel after Show all 7 click")
      await Bun.sleep(500)

      const attentionShown = await findNode(
        (n) => /Question seven: update landing copy/i.test(n.name ?? n.value ?? ""),
        "Attention list after Show all 7",
      )

      const mainWin = await waitWin(pid, isMainWindow, "main window after Show all 7")
      await shotRect("after-show-all-click", clampRect(mainWin.x, mainWin.y, mainWin.w, mainWin.h))

      return `closedOnce=${JSON.stringify(closedOnce.panel)} node=${attentionShown.name ?? attentionShown.value}`
    })

    await step("switch off removes icon from menu bar", async () => {
      await tap("settings")
      await findNode((n) => n.key === "settings-alerts", "settings-alerts tab")
      await tap("settings-alerts")
      await findNode((n) => n.key === "show-in-menu-bar", "show-in-menu-bar switch")
      await tap("show-in-menu-bar")
      await waitStatusGone(pid, "status bar icon after switch off")
      await Bun.sleep(400)

      const mainWin = await waitWin(pid, isMainWindow, "main window on Alerts settings")
      await shotRect("switch-off-settings", clampRect(mainWin.x, mainWin.y, mainWin.w, mainWin.h))
      await shotRect("switch-off-menubar", clampRect(screenW - 380, 0, 380, 44))

      const settingsFile = path.join(work, "vibest/desktop/settings.json")
      const saved = await fs.readFile(settingsFile, "utf8").catch(() => "")

      return `saved=${saved.trim()}`
    })
  } catch (error) {
    bad++
    await log("FAIL", String(error))
    await shotRect("end-full", [0, 0, screenW, screenH]).catch(() => {})
  } finally {
    client?.kill()
    await client?.exited
    slot.kill("SIGTERM")
    await slot.exited
  }

  return bad
}

const main = async () => {
  let failures = 0

  for (const theme of ["light", "dark"]) failures += await go(theme)

  process.exit(failures === 0 ? 0 : 1)
}

await main()
