import fs from "node:fs/promises"
import path from "node:path"

import { SES_CHOSEN, startMockVibestd } from "./mock-vibestd.ts"

const root = path.resolve(import.meta.dirname, "../..")
const out = path.join(root, "walk-out")
const logDir = path.join(out, "logs")
const vibestHome = "/tmp/see-through-home"
const desktopDir = path.join(vibestHome, "desktop")
const settingsFile = path.join(desktopDir, "settings.json")
const wallpaperDir = "/tmp/see-through-wallpapers"
const sock = "/tmp/walk.sock"
const bundleDir = "/tmp/walk-bundles/vibest"

interface InspectElement {
  key?: string
  path?: string
  role?: string
  text?: string
  label?: string
  fill?: string
  color?: string
  rect?: readonly number[]
}

interface A11yNode {
  role?: string
  key?: string
  name?: string
  bounds?: readonly number[]
  children?: readonly A11yNode[]
}

interface DeskInfo {
  screen: {
    x: number
    y: number
    w: number
    h: number
    scale: number
    pixelW: number
    pixelH: number
    visibleW: number
    visibleH: number
    menuBarH: number
    dockBottomH: number
  }
  reduceTransparency: boolean
  desktopImage: string
  darkMode: string
  modes: ReadonlyArray<{ w: number; h: number; pw: number; ph: number; scale: number }>
  windows: ReadonlyArray<{ owner: string; pid: number; x: number; y: number; w: number; h: number }>
}

interface BandSample {
  imgW: number
  imgH: number
  scaleX: number
  scaleY: number
  bands: ReadonlyArray<{ frac: number; y: number; rgb: readonly [number, number, number] }>
}

interface ModeResult {
  changed: boolean
  w: number
  h: number
  pw: number
  ph: number
}

interface ActivateResult {
  activated: boolean
  frontmostPid: number
  frontmostName: string
  isActive: boolean
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

interface CropInfo {
  imgW: number
  imgH: number
  cropX: number
  cropY: number
  cropW: number
  cropH: number
  scaleX: number
  scaleY: number
}

interface ShotMeta {
  name: string
  mode: "light" | "dark"
  wallpaper: "dark" | "bright"
  transparency: number
  applied: string
  placed: Rect
  cropLogical: Rect
  cropInfo: CropInfo
  sample: BandSample
}

interface TreePayload {
  tree?: { accessibility?: A11yNode; elements?: readonly InspectElement[] }
  accessibility?: A11yNode
  elements?: readonly InspectElement[]
}

interface WallpaperResult {
  method: string
  backdrop: Bun.Subprocess | undefined
}

interface SettingsPayload {
  colorMode: "light" | "dark"
  sidebarTransparency?: number
  theme?: { light: string; dark: string }
}

const LEVELS: readonly number[] = [0, 20, 35, 40]

const alphaHex = (percent: number) =>
  Math.round(((100 - percent) / 100) * 255)
    .toString(16)
    .padStart(2, "0")

const expectedShellFill = (mode: "light" | "dark", percent: number) => {
  const base = mode === "dark" ? "#111111" : "#f4f4f4"

  return `${base}${alphaHex(percent)}`
}

const run = async (argv: readonly string[], cwd = root) => {
  const p = Bun.spawn([...argv], { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]

  if ((await p.exited) !== 0) {
    throw new Error(`${argv.join(" ").slice(0, 200)}: ${stderr.slice(0, 800)}${stdout.slice(0, 300)}`)
  }

  return stdout
}

const runSoft = async (argv: readonly string[], cwd = root) => {
  const p = Bun.spawn([...argv], { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]

  return { code: await p.exited, stdout: stdout.trim(), stderr: stderr.trim() }
}

const desk = async <T>(...args: ReadonlyArray<string | number>): Promise<T> => {
  const parsed: T = JSON.parse(await run(["desk", ...args.map(String)]))

  return parsed
}

const act = (...args: ReadonlyArray<string | number>) => run(["act", ...args.map(String)])

const inspect = (action: string, ...args: readonly string[]) =>
  run(["rune", "inspect", action, "--socket", sock, ...args], root)

const log = async <T>(label: string, payload?: T) => {
  const line = payload === undefined ? label : `${label} ${JSON.stringify(payload)}`
  console.log(line)
  await fs.appendFile(path.join(logDir, "run.log"), `${line}\n`)
}

const writeSettings = async (payload: SettingsPayload) => {
  const body = JSON.stringify(payload, null, 2) + "\n"
  const tmp = `${settingsFile}.tmp`
  await fs.writeFile(tmp, body)
  await fs.rename(tmp, settingsFile)
}

const initRepos = async () => {
  for (const name of ["vibest", "notebook", "website", "docs"]) {
    const dir = `/tmp/see-through-repos/${name}`
    await fs.rm(dir, { recursive: true, force: true })
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, "README.md"), `# ${name}\n`)
    await run(["git", "init", "-q", "-b", "main"], dir)
    await run(["git", "config", "user.name", "walk"], dir)
    await run(["git", "config", "user.email", "walk@example.com"], dir)
    await run(["git", "add", "README.md"], dir)
    await run(["git", "commit", "-q", "-m", "init"], dir)
  }
}

const appBinary = async () => {
  const bundle = path.join(bundleDir, "Vibest.app")

  const execName = (
    await run(["/usr/libexec/PlistBuddy", "-c", "Print :CFBundleExecutable", path.join(bundle, "Contents/Info.plist")])
  ).trim()

  return path.join(bundle, "Contents/MacOS", execName)
}

const getTree = async () => {
  const raw = await inspect("tree", "--compact")
  const parsed: TreePayload = JSON.parse(raw)
  const a11yRoot = parsed.tree?.accessibility ?? parsed.accessibility
  const elements = parsed.tree?.elements ?? parsed.elements ?? []
  const nodes: A11yNode[] = []

  const walk = (n: A11yNode | undefined) => {
    if (!n) return

    nodes.push(n)

    for (const child of n.children ?? []) walk(child)
  }

  walk(a11yRoot)

  return { raw, nodes, elements }
}

const tap = async (key: string) => {
  await inspect("input", "--compact", JSON.stringify([{ type: "tap", key }]))
  await Bun.sleep(450)
}

const clearSyntheticHover = async () => {
  await inspect("input", "--compact", JSON.stringify([{ type: "move", x: 1, y: 1 }])).catch(() => {})
}

const waitForNode = async (pred: (n: A11yNode) => boolean, label: string, seconds = 20) => {
  let lastError = ""

  for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
    try {
      const { nodes } = await getTree()
      const found = nodes.find(pred)

      if (found) return found
    } catch (error) {
      lastError = String(error)
    }

    if (Date.now() > end) throw new Error(`timed out waiting for node: ${label} (${lastError})`)
  }
}

const waitForElement = async (pred: (e: InspectElement) => boolean, label: string, seconds = 15) => {
  let lastError = ""

  for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
    try {
      const { elements } = await getTree()
      const found = elements.find(pred)

      if (found) return found
    } catch (error) {
      lastError = String(error)
    }

    if (Date.now() > end) throw new Error(`timed out waiting for element: ${label} (${lastError})`)
  }
}

const waitForShellFill = async (expectedHex: string, seconds = 10) => {
  const want = expectedHex.toLowerCase()
  let lastFill: string | undefined

  for (const end = Date.now() + seconds * 1000; ; await Bun.sleep(250)) {
    try {
      const { elements } = await getTree()
      const page = elements.find((e) => e.key === "shell-page")
      const fill = page?.fill?.toLowerCase()

      if (fill === want) return fill

      if (fill !== undefined) lastFill = fill
    } catch {}

    if (Date.now() > end) {
      if (lastFill === undefined) {
        await log("shell-page fill absent from inspect tree; proceeding after settle", { want })

        return "unreported"
      }

      throw new Error(`shell-page fill did not reach ${want} (last: ${lastFill})`)
    }
  }
}

const desktopLooksLike = (sample: BandSample, kind: "dark" | "bright") => {
  const top = sample.bands[0]?.rgb ?? [0, 0, 0]
  const mid = sample.bands[2]?.rgb ?? [0, 0, 0]
  const bot = sample.bands[4]?.rgb ?? [0, 0, 0]

  if (kind === "bright") {
    return top[0] > 215 && top[1] > 205 && mid[0] > 215 && bot[0] > 215
  }

  const orangeTop = top[0] - top[2] > 35
  const tealBot = bot[2] - bot[0] > 20 || bot[1] - bot[0] > 20

  return orangeTop && tealBot
}

const setWallpaperVerified = async (
  kind: "dark" | "bright",
  wallpaperPath: string,
  screen: DeskInfo["screen"],
  currentBackdrop: Bun.Subprocess | undefined,
): Promise<WallpaperResult> => {
  if (currentBackdrop) {
    currentBackdrop.kill("SIGTERM")
    await currentBackdrop.exited
  }

  const unique = path.join(wallpaperDir, `${kind}-${Date.now()}.png`)
  await fs.copyFile(wallpaperPath, unique)

  const checkScreen = async (tag: string) => {
    const shot = path.join(logDir, `desktop-${kind}-${tag}.png`)
    await run(["screencapture", "-x", shot])

    const sample = await desk<BandSample>(
      "sample-bands",
      shot,
      8,
      Math.max(40, screen.menuBarH + 16),
      36,
      screen.h - Math.max(80, screen.menuBarH + screen.dockBottomH + 32),
      screen.w,
      screen.h,
    )

    await log(`wallpaper check (${kind}/${tag}):`, sample)

    return desktopLooksLike(sample, kind)
  }

  await desk("wallpaper", unique)
  await Bun.sleep(2000)

  if (await checkScreen("nsworkspace")) {
    await log(`wallpaper ${kind} active via NSWorkspace.setDesktopImageURL`)

    return { method: "NSWorkspace", backdrop: undefined }
  }

  await runSoft([
    "osascript",
    "-e",
    `tell application "System Events" to set picture of every desktop to POSIX file "${unique}"`,
  ])
  await Bun.sleep(2500)

  if (await checkScreen("system-events")) {
    await log(`wallpaper ${kind} active via System Events`)

    return { method: "SystemEvents", backdrop: undefined }
  }

  await runSoft(["killall", "WallpaperAgent"])
  await Bun.sleep(2500)

  if (await checkScreen("after-wallpaperagent")) {
    await log(`wallpaper ${kind} active after restarting WallpaperAgent`)

    return { method: "WallpaperAgent", backdrop: undefined }
  }

  await log(`WARNING: macOS WallpaperAgent ignored ${kind} wallpaper; launching desktop-level backdrop window`)

  const backdrop = Bun.spawn(["desk", "backdrop", unique], {
    stdout: "pipe",
    stderr: "pipe",
  })

  await Bun.sleep(1500)

  if (await checkScreen("backdrop")) {
    await log(`wallpaper ${kind} active via desktop-level backdrop window`)

    return { method: "DesktopBackdrop", backdrop }
  }

  throw new Error(`failed to display ${kind} wallpaper on screen`)
}

const main = async () => {
  await fs.mkdir(logDir, { recursive: true })
  await fs.mkdir(desktopDir, { recursive: true })
  await fs.mkdir(wallpaperDir, { recursive: true })
  await fs.rm(sock, { force: true })

  const swVers = await runSoft(["sw_vers"])
  const defaultsRt = await runSoft(["defaults", "read", "com.apple.universalaccess", "reduceTransparency"])
  await log("sw_vers:", swVers.stdout)
  await log("defaults reduceTransparency:", defaultsRt)

  await runSoft([
    "osascript",
    "-e",
    'tell application "System Events" to tell appearance preferences to set dark mode to true',
  ])
  await Bun.sleep(500)

  const modeResult = await desk<ModeResult>("best-mode")
  await log("best-mode:", modeResult)
  await Bun.sleep(500)

  let info = await desk<DeskInfo>("info")
  await log("desk info:", info)

  if (info.reduceTransparency) {
    await log("reduceTransparency was ON; turning off")
    await runSoft(["defaults", "write", "com.apple.universalaccess", "reduceTransparency", "-bool", "false"])
    await Bun.sleep(800)
    info = await desk<DeskInfo>("info")
    await log("desk info after toggle:", { reduceTransparency: info.reduceTransparency })

    if (info.reduceTransparency) {
      throw new Error("macOS Reduce transparency is ON and could not be turned off")
    }
  }

  await desk("hide-others", -1)
  await Bun.sleep(500)

  const wallpapers = await desk<{ dark: string; bright: string }>(
    "make-wallpapers",
    wallpaperDir,
    info.screen.pixelW,
    info.screen.pixelH,
  )

  await log("wallpapers generated:", wallpapers)
  await fs.copyFile(wallpapers.dark, path.join(logDir, "wallpaper-dark.png"))
  await fs.copyFile(wallpapers.bright, path.join(logDir, "wallpaper-bright.png"))

  await initRepos()
  const mockServer = startMockVibestd(vibestHome, root, path.join(logDir, "mock-vibestd.log"))

  let backdrop: Bun.Subprocess | undefined
  let client: Bun.Subprocess | undefined

  const appBin = await appBinary()
  const menuBarH = Math.max(25, Math.ceil(info.screen.menuBarH))
  const dockBottomH = Math.max(0, Math.ceil(info.screen.dockBottomH))
  const winW = Math.min(1280, Math.floor(info.screen.w - 120))
  const availH = info.screen.h - menuBarH - dockBottomH
  const winH = Math.min(800, Math.floor(availH - 80))
  const winX = Math.max(60, Math.round((info.screen.w - winW) / 2))
  const winY = menuBarH + Math.max(40, Math.round((availH - winH) / 2))

  const chosenKey = `session-row-session:00000000-0000-4000-8000-000000000001:${SES_CHOSEN}`
  const reviewKey = "session-row-session:00000000-0000-4000-8000-000000000001:ses_000000000002FixtureFixture"
  const websiteRowKey = "session-row-session:00000000-0000-4000-8000-000000000001:ses_000000000006FixtureFixture"

  const launchAndArrange = async (tag: string) => {
    await fs.rm(sock, { force: true })
    await log(`launching Vibest.app (${tag}):`, { appBin, winX, winY, winW, winH })

    const proc = Bun.spawn([appBin, "--inspect-socket", sock, "--size", `${winW}x${winH}`], {
      cwd: root,
      env: { ...process.env, VIBEST_HOME: vibestHome },
      stdout: Bun.file(path.join(logDir, `client-${tag}.log`)),
      stderr: Bun.file(path.join(logDir, `client-${tag}-errors.log`)),
    })

    await waitForNode((n) => n.key === "project-github.com/acme/vibest", "vibest project in sidebar", 30)
    await waitForNode((n) => n.key === "project-github.com/acme/website", "website project in sidebar", 20)

    await desk("hide-others", proc.pid)
    await desk("activate", proc.pid)
    await Bun.sleep(500)

    let placed: Rect | undefined

    for (let i = 0; i < 20; i++) {
      try {
        placed = await desk<Rect>("position", proc.pid, winX, winY, winW, winH)
        break
      } catch {
        await Bun.sleep(250)
      }
    }

    if (!placed) throw new Error(`window bounds not found for pid ${proc.pid}`)

    const active = await desk<ActivateResult>("activate", proc.pid)
    await log(`window placed & activated (${tag}):`, { placed, active })

    const initial = await getTree()

    if (!initial.nodes.some((n) => n.key === reviewKey)) {
      await tap("project-github.com/acme/vibest")
    }

    await waitForNode((n) => n.key === chosenKey, "Desktop layout row", 15)
    await tap(chosenKey)

    const chatBtnKey = `pane-chat-session:00000000-0000-4000-8000-000000000001:${SES_CHOSEN}`
    const termBtnKey = `pane-terminal-session:00000000-0000-4000-8000-000000000001:${SES_CHOSEN}`

    const paneToggle = await waitForNode(
      (n) => n.key === chatBtnKey || n.key === termBtnKey,
      "pane chat/terminal toggle",
      10,
    ).catch(() => undefined)

    if (paneToggle?.key === chatBtnKey) {
      await tap(chatBtnKey)
      await Bun.sleep(800)
    }

    const beforeWebsite = await getTree()

    if (!beforeWebsite.nodes.some((n) => n.key === websiteRowKey)) {
      await tap("project-github.com/acme/website")
    }

    await waitForNode((n) => n.key === websiteRowKey, "website expanded row", 15)
    await clearSyntheticHover()
    await Bun.sleep(600)

    return { proc, placed }
  }

  const cropWindowFrom = async (fullPath: string, outName: string, placed: Rect) => {
    const pad = 60
    const cropX = Math.max(0, placed.x - pad)
    const cropY = Math.max(menuBarH, placed.y - pad)
    const cropRight = Math.min(info.screen.w, placed.x + placed.w + pad)
    const cropBottom = Math.min(info.screen.h - dockBottomH, placed.y + placed.h + pad)
    const cropW = cropRight - cropX
    const cropH = cropBottom - cropY
    const outPath = path.join(out, `${outName}.png`)

    const cropInfo = await desk<CropInfo>(
      "crop",
      fullPath,
      outPath,
      cropX,
      cropY,
      cropW,
      cropH,
      info.screen.w,
      info.screen.h,
    )

    const sample = await desk<BandSample>(
      "sample-bands",
      fullPath,
      placed.x + 2,
      placed.y + 50,
      4,
      placed.h - 100,
      info.screen.w,
      info.screen.h,
    )

    return { cropLogical: { x: cropX, y: cropY, w: cropW, h: cropH }, cropInfo, sample }
  }

  const bringFront = async (pid: number, moveCursorAway: boolean, placed: Rect) => {
    await desk("activate", pid)
    await runSoft([
      "osascript",
      "-e",
      `tell application "System Events" to set frontmost of first process whose unix id is ${pid} to true`,
    ])

    if (moveCursorAway) {
      await clearSyntheticHover()
      await act("move", Math.max(4, placed.x - 24), Math.max(40, placed.y + 10))
    }

    await Bun.sleep(500)
  }

  const captureShot = async (name: string, pid: number, placed: Rect, moveCursorAway = true) => {
    await bringFront(pid, moveCursorAway, placed)
    const fullPath = path.join(logDir, `full-${name}.png`)
    await run(["screencapture", "-x", fullPath])
    const cropped = await cropWindowFrom(fullPath, name, placed)
    const { raw } = await getTree()
    await fs.writeFile(path.join(logDir, `tree-${name}.json`), raw)

    return cropped
  }

  try {
    const firstWp = await setWallpaperVerified("dark", wallpapers.dark, info.screen, undefined)
    backdrop = firstWp.backdrop

    await writeSettings({ colorMode: "dark", sidebarTransparency: 0 })
    const launched = await launchAndArrange("main")
    client = launched.proc
    const placed = launched.placed

    const captureMeta: Record<string, ShotMeta> = {}

    const captureWallpaperMatrix = async (wallpaperKind: "dark" | "bright") => {
      for (const mode of ["dark", "light"] as const) {
        for (const percent of LEVELS) {
          await writeSettings({ colorMode: mode, sidebarTransparency: percent })
          const applied = await waitForShellFill(expectedShellFill(mode, percent), 10)
          await Bun.sleep(1500)

          const name = `${wallpaperKind}-wp-${mode}-${percent}`
          const { cropLogical, cropInfo, sample } = await captureShot(name, client!.pid, placed, true)

          captureMeta[name] = {
            name,
            mode,
            wallpaper: wallpaperKind,
            transparency: percent,
            applied,
            placed,
            cropLogical,
            cropInfo,
            sample,
          }
          await log(`captured ${name}:`, { applied, sample })
        }
      }
    }

    await captureWallpaperMatrix("dark")

    const brightWp = await setWallpaperVerified("bright", wallpapers.bright, info.screen, backdrop)
    backdrop = brightWp.backdrop
    await desk("activate", client.pid)
    await Bun.sleep(800)

    await captureWallpaperMatrix("bright")

    await writeSettings({ colorMode: "dark", sidebarTransparency: 35 })
    await waitForShellFill(expectedShellFill("dark", 35), 10)
    await Bun.sleep(800)
    await tap("toggle-sidebar")
    await Bun.sleep(600)
    await bringFront(client.pid, false, placed)
    await act("move", placed.x + 6, placed.y + placed.h - 80)
    await waitForElement((e) => e.key === "sidebar-face", "floating sidebar-face dark", 10)
    await Bun.sleep(700)
    const floatingDark = await captureShot("floating-dark-35", client.pid, placed, false)
    await log("captured floating-dark-35:", floatingDark.sample)

    await writeSettings({ colorMode: "light", sidebarTransparency: 35 })
    await waitForShellFill(expectedShellFill("light", 35), 10)
    await Bun.sleep(800)
    await act("move", placed.x + 6, placed.y + placed.h - 80)
    await waitForElement((e) => e.key === "sidebar-face", "floating sidebar-face light", 10)
    await Bun.sleep(700)
    const floatingLight = await captureShot("floating-light-35", client.pid, placed, false)
    await log("captured floating-light-35:", floatingLight.sample)

    await act("move", Math.max(4, placed.x - 24), Math.max(40, placed.y + 10))
    await Bun.sleep(600)
    await tap("toggle-sidebar")
    await Bun.sleep(600)

    await writeSettings({ colorMode: "dark", sidebarTransparency: 0 })
    await waitForShellFill(expectedShellFill("dark", 0), 10)
    await tap("settings")
    await waitForElement((e) => e.key === "setting-sidebar-transparency", "sidebar transparency setting row", 15)
    await Bun.sleep(700)

    const settings0 = await captureShot("settings-dark-0", client.pid, placed, true)
    await log("captured settings-dark-0:", settings0.sample)

    const sliderEl = await waitForElement((e) => e.key === "sidebar-transparency", "slider element", 10)

    const knobEl = await waitForElement(
      (e) => e.path?.endsWith("/sidebar-transparency/knob") === true,
      "slider knob element",
      10,
    )

    if (!sliderEl.rect || !knobEl.rect) {
      throw new Error("slider or knob rect missing")
    }

    const sx0 = Math.round(placed.x + knobEl.rect[0]! + knobEl.rect[2]! / 2)
    const sy0 = Math.round(placed.y + knobEl.rect[1]! + knobEl.rect[3]! / 2)
    const travel = sliderEl.rect[2]! - knobEl.rect[2]!
    const sx1 = Math.round(sx0 + travel * 0.5)
    const sx2 = Math.round(sx0 + travel * (35 / 40))

    await bringFront(client.pid, false, placed)
    const fullDrag1 = path.join(logDir, "full-settings-drag-1.png")
    const fullDrag2 = path.join(logDir, "full-settings-drag-2.png")
    await log("dragging slider:", { sx0, sy0, sx1, sx2, travel })
    await act("drag-snap", sx0, sy0, sx1, sy0, fullDrag1, sx2, sy0, fullDrag2)
    await Bun.sleep(600)

    const drag1 = await cropWindowFrom(fullDrag1, "settings-drag-1", placed)
    const drag2 = await cropWindowFrom(fullDrag2, "settings-drag-2", placed)
    const afterDragTree = await getTree()
    await fs.writeFile(path.join(logDir, "tree-settings-after-drag.json"), afterDragTree.raw)
    const afterDragValue = afterDragTree.elements.find((e) => e.key === "sidebar-transparency-value")?.text
    const afterDragFile = await fs.readFile(settingsFile, "utf8")
    await log("after slider drag:", { afterDragValue, afterDragFile, drag1: drag1.sample, drag2: drag2.sample })

    if (afterDragValue !== "35%") {
      throw new Error(`expected slider value 35% after drag, got ${afterDragValue}`)
    }

    const afterDragSettings: SettingsPayload = JSON.parse(afterDragFile)

    if (afterDragSettings.sidebarTransparency !== 35) {
      throw new Error(`expected settings.json sidebarTransparency=35 after drag, got ${afterDragFile}`)
    }

    await captureShot("settings-dark-35", client.pid, placed, true)

    await writeSettings({ colorMode: "light", sidebarTransparency: 35 })
    await waitForShellFill(expectedShellFill("light", 35), 10)
    await Bun.sleep(800)
    await captureShot("settings-light-35", client.pid, placed, true)

    await writeSettings({ colorMode: "dark", sidebarTransparency: 35 })
    await waitForShellFill(expectedShellFill("dark", 35), 10)
    await Bun.sleep(600)
    await tap("dark-theme-trigger")
    await waitForNode((n) => n.key === "dark-theme-option-ink", "ink dark theme option", 10)
    await tap("dark-theme-option-ink")
    await Bun.sleep(800)

    const inkSettingsText = await fs.readFile(settingsFile, "utf8")
    const inkSettings: SettingsPayload = JSON.parse(inkSettingsText)
    await log("after dark theme change to ink:", inkSettings)

    if (inkSettings.sidebarTransparency !== 35 || inkSettings.theme?.dark !== "ink") {
      throw new Error(`expected ink dark theme with sidebarTransparency=35, got ${inkSettingsText}`)
    }

    await tap(chosenKey)
    await Bun.sleep(1000)
    const themeInk = await captureShot("theme-ink-dark-35", client.pid, placed, true)
    await log("captured theme-ink-dark-35:", themeInk.sample)

    client.kill("SIGTERM")
    await client.exited
    client = undefined

    await writeSettings({ colorMode: "dark", sidebarTransparency: 35 })
    await runSoft(["defaults", "write", "com.apple.universalaccess", "reduceTransparency", "-bool", "true"])
    await Bun.sleep(800)
    const rtInfo = await desk<DeskInfo>("info")
    await log("desk info with reduceTransparency ON:", { reduceTransparency: rtInfo.reduceTransparency })

    if (!rtInfo.reduceTransparency) {
      throw new Error("failed to enable macOS Reduce transparency")
    }

    const rtLaunched = await launchAndArrange("reduced")
    client = rtLaunched.proc
    const rtPlaced = rtLaunched.placed
    const rtApplied = await waitForShellFill(expectedShellFill("dark", 0), 10)
    await Bun.sleep(1000)
    const rtMain = await captureShot("reduced-dark-35", client.pid, rtPlaced, true)
    await log("captured reduced-dark-35:", { rtApplied, sample: rtMain.sample })

    await tap("settings")
    await waitForElement((e) => e.text === "Off while macOS reduces transparency.", "reduced transparency note", 15)
    await Bun.sleep(600)
    const rtSettings = await captureShot("reduced-settings-35", client.pid, rtPlaced, true)
    await log("captured reduced-settings-35:", rtSettings.sample)

    const d40 = captureMeta["dark-wp-dark-40"]!.sample.bands[2]!.rgb
    const b40 = captureMeta["bright-wp-dark-40"]!.sample.bands[2]!.rgb
    const l40Dark = captureMeta["dark-wp-light-40"]!.sample.bands[2]!.rgb
    const l40Bright = captureMeta["bright-wp-light-40"]!.sample.bands[2]!.rgb

    const summary = {
      screen: info.screen,
      placed,
      wallpaperMethods: { dark: firstWp.method, bright: brightWp.method },
      dark40DarkWpRgb: d40,
      dark40BrightWpRgb: b40,
      light40DarkWpRgb: l40Dark,
      light40BrightWpRgb: l40Bright,
      darkBrightMinusDarkLuma: 0.2126 * (b40[0] - d40[0]) + 0.7152 * (b40[1] - d40[1]) + 0.0722 * (b40[2] - d40[2]),
      lightBrightMinusDarkLuma:
        0.2126 * (l40Bright[0] - l40Dark[0]) +
        0.7152 * (l40Bright[1] - l40Dark[1]) +
        0.0722 * (l40Bright[2] - l40Dark[2]),
      afterDragValue,
      inkSettings,
      shots: captureMeta,
    }

    await fs.writeFile(path.join(out, "walk-summary.json"), JSON.stringify(summary, null, 2) + "\n")
    await log("walk summary:", summary)

    if (summary.darkBrightMinusDarkLuma < 15) {
      throw new Error(`macOS runner did not draw behind-window blur in dark mode: ${JSON.stringify({ d40, b40 })}`)
    }
  } catch (error) {
    await log("FATAL:", String(error))
    await runSoft(["screencapture", "-x", path.join(logDir, "fail-screen.png")])
    await inspect("tree", "--compact")
      .then((raw) => fs.writeFile(path.join(logDir, "fail-tree.json"), raw))
      .catch(() => {})
    throw error
  } finally {
    await runSoft(["defaults", "write", "com.apple.universalaccess", "reduceTransparency", "-bool", "false"])
    client?.kill("SIGTERM")
    await client?.exited
    backdrop?.kill("SIGTERM")
    await backdrop?.exited
    mockServer.stop(true)
  }
}

await main()
