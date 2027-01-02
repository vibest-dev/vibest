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

interface Rect {
  x: number
  y: number
  w: number
  h: number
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

type Mode = "dark" | "light"

interface Look {
  readonly name: string
  readonly transparency: number
  readonly panes: boolean
  readonly blur: number
}

const LOOKS: readonly Look[] = [
  { name: "t20", transparency: 20, panes: false, blur: 24 },
  { name: "t20-panes", transparency: 20, panes: true, blur: 24 },
  { name: "t40-panes", transparency: 40, panes: true, blur: 24 },
  { name: "t40-panes-sharp", transparency: 40, panes: true, blur: 0 },
  { name: "t40-panes-blur64", transparency: 40, panes: true, blur: 64 },
]

const THEMES = {
  light: [
    "vibest-light",
    "atom-one-light",
    "catppuccin-latte",
    "everforest-light",
    "gruvbox-light",
    "rose-pine-dawn",
    "solarized-light",
    "tokyo-night-light",
  ],
  dark: [
    "vibest-dark",
    "ink",
    "moss",
    "atom-one-dark",
    "catppuccin-mocha",
    "everforest-dark",
    "gruvbox-dark",
    "rose-pine",
    "solarized-dark",
    "tokyo-night",
  ],
} as const

interface Chosen {
  readonly theme?: string
  readonly colorMode: Mode
  readonly sidebarTransparency: number
  readonly panesToo?: boolean
  readonly blur?: number
}

const writeSettings = async (body: Chosen) => {
  const tmp = `${settingsFile}.tmp`
  await fs.writeFile(tmp, JSON.stringify(body, null, 2) + "\n")
  await fs.rename(tmp, settingsFile)
}

const luminance = (rgb: readonly number[]) => {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255

    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })

  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

const contrasts = async (shot: string, placed: Rect, screen: DeskInfo["screen"]) => {
  const { raw, elements } = await getTree()

  const texts = elements.filter((e) => {
    const [x, y, w, h] = e.rect ?? [0, 0, 0, 0]

    return e.text && e.color && w! > 2 && h! > 2 && x! >= 0 && y! >= 0 && x! + w! <= placed.w && y! + h! <= placed.h
  })

  const rects = texts.map((e) => [placed.x + e.rect![0]!, placed.y + e.rect![1]!, e.rect![2]!, e.rect![3]!])
  const rectsFile = `${shot}.rects.json`
  await fs.writeFile(rectsFile, JSON.stringify(rects))
  const grounds = await desk<number[][]>("grounds", shot, rectsFile, screen.w, screen.h)
  await fs.rm(rectsFile)
  const drawer = elements.find((e) => e.key === "sidebar-drawer")?.rect
  const edge = drawer ? drawer[0]! + drawer[2]! - 8 : 0

  const all = texts.map((e, i) => {
    const hex = e.color!.replace("#", "")
    const ink = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16))
    const alpha = hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1
    const ground = grounds[i]!
    const over = ink.map((c, n) => c * alpha + ground[n]! * (1 - alpha))
    const [hi, lo] = [luminance(over), luminance(ground)].sort((a, b) => b - a)

    return {
      text: e.text!.slice(0, 40),
      color: e.color,
      ground,
      where: e.rect![0]! >= edge ? "panes" : "sidebar",
      ratio: Math.round(((hi! + 0.05) / (lo! + 0.05)) * 100) / 100,
    }
  })

  return { raw, all }
}

type Measured = Awaited<ReturnType<typeof contrasts>>["all"]

interface Lowest {
  readonly panes: Measured
  readonly sidebar: Measured
}

const main = async () => {
  await fs.mkdir(logDir, { recursive: true })
  await fs.mkdir(desktopDir, { recursive: true })
  await fs.mkdir(wallpaperDir, { recursive: true })
  await fs.rm(sock, { force: true })

  await desk("best-mode")
  await Bun.sleep(500)
  const info = await desk<DeskInfo>("info")
  await log("desk info:", { screen: info.screen, reduceTransparency: info.reduceTransparency })

  if (info.reduceTransparency) throw new Error("macOS Reduce transparency is ON")

  await desk("hide-others", -1)

  const wallpapers = await desk<{ dark: string; bright: string }>(
    "make-wallpapers",
    wallpaperDir,
    info.screen.pixelW,
    info.screen.pixelH,
  )

  await initRepos()
  const mockServer = startMockVibestd(vibestHome, root, path.join(logDir, "mock-vibestd.log"))
  const menuBarH = Math.max(25, Math.ceil(info.screen.menuBarH))
  const dockBottomH = Math.max(0, Math.ceil(info.screen.dockBottomH))
  const winW = Math.min(1280, Math.floor(info.screen.w - 120))
  const availH = info.screen.h - menuBarH - dockBottomH
  const winH = Math.min(800, Math.floor(availH - 80))
  const winX = Math.max(60, Math.round((info.screen.w - winW) / 2))
  const winY = menuBarH + Math.max(40, Math.round((availH - winH) / 2))
  let backdrop: Bun.Subprocess | undefined
  let client: Bun.Subprocess | undefined
  const report: Record<string, Lowest> = {}

  const launch = async (binary: string) => {
    client?.kill("SIGTERM")
    await client?.exited
    await fs.rm(sock, { force: true })
    client = Bun.spawn([binary, "--inspect-socket", sock, "--size", `${winW}x${winH}`], {
      cwd: root,
      env: { ...process.env, VIBEST_HOME: vibestHome },
      stdout: Bun.file(path.join(logDir, "client.log")),
      stderr: Bun.file(path.join(logDir, "client-errors.log")),
    })
    await waitForNode((n) => n.key === "project-github.com/acme/vibest", "vibest project in sidebar", 30)
    await desk("hide-others", client.pid)
    await desk("activate", client.pid)
    await Bun.sleep(500)
    const placed = await desk<Rect>("position", client.pid, winX, winY, winW, winH)
    const chosenKey = `session-row-session:00000000-0000-4000-8000-000000000001:${SES_CHOSEN}`
    const reviewKey = "session-row-session:00000000-0000-4000-8000-000000000001:ses_000000000002FixtureFixture"

    if (!(await getTree()).nodes.some((n) => n.key === reviewKey)) await tap("project-github.com/acme/vibest")

    await waitForNode((n) => n.key === chosenKey, "Desktop layout row", 15)
    await tap(chosenKey)
    const chatKey = `pane-chat-session:00000000-0000-4000-8000-000000000001:${SES_CHOSEN}`

    if ((await getTree()).nodes.some((n) => n.key === chatKey)) await tap(chatKey)

    await Bun.sleep(1500)

    return placed
  }

  const capture = async (name: string, placed: Rect) => {
    await desk("activate", client!.pid)
    await act("move", Math.max(4, placed.x - 24), Math.max(40, placed.y + 10))
    await Bun.sleep(1500)
    const full = path.join(logDir, `${name}.full.png`)
    await run(["screencapture", "-x", full])
    const measured = await contrasts(full, placed, info.screen)
    await fs.writeFile(path.join(logDir, `${name}.tree.json`), measured.raw)
    const pad = 40
    await desk(
      "crop",
      full,
      path.join(out, `${name}.png`),
      Math.max(0, placed.x - pad),
      Math.max(menuBarH, placed.y - pad),
      placed.w + pad * 2,
      placed.h + pad * 2,
      info.screen.w,
      info.screen.h,
    )
    await fs.rm(full)

    const low = (where: string) =>
      measured.all
        .filter((each) => each.where === where)
        .sort((a, b) => a.ratio - b.ratio)
        .slice(0, 5)

    report[name] = { panes: low("panes"), sidebar: low("sidebar") }
    await log(name, report[name])
    await fs.writeFile(path.join(out, "contrast.json"), JSON.stringify(report, null, 2) + "\n")
  }

  try {
    for (const wallpaper of ["dark", "bright"] as const) {
      const set = await setWallpaperVerified(wallpaper, wallpapers[wallpaper], info.screen, backdrop)
      backdrop = set.backdrop

      for (const mode of ["dark", "light"] as const satisfies readonly Mode[]) {
        await writeSettings({ colorMode: mode, sidebarTransparency: 20 })
        let placed = await launch("/tmp/walk-bundles/main/vibest-desktop")
        await capture(`${wallpaper}-wallpaper-${mode}-before-t20`, placed)

        await writeSettings({ colorMode: mode, sidebarTransparency: 20 })
        placed = await launch(await appBinary())

        for (const look of LOOKS) {
          await writeSettings({
            colorMode: mode,
            sidebarTransparency: look.transparency,
            panesToo: look.panes,
            blur: look.blur,
          })
          await capture(`${wallpaper}-wallpaper-${mode}-${look.name}`, placed)
        }

        for (const theme of THEMES[mode]) {
          await writeSettings({ colorMode: mode, theme, sidebarTransparency: 40, panesToo: true, blur: 24 })
          await capture(`${wallpaper}-wallpaper-${mode}-theme-${theme}`, placed)
        }

        await tap("settings")
        await Bun.sleep(1000)
        await capture(`${wallpaper}-wallpaper-${mode}-settings`, placed)
      }
    }
  } catch (error) {
    await log("FATAL:", String(error))
    await runSoft(["screencapture", "-x", path.join(logDir, "fail-screen.png")])
    await inspect("tree", "--compact")
      .then((raw) => fs.writeFile(path.join(logDir, "fail-tree.json"), raw))
      .catch(() => {})
    throw error
  } finally {
    client?.kill("SIGTERM")
    await client?.exited
    backdrop?.kill("SIGTERM")
    await backdrop?.exited
    mockServer.stop(true)
  }
}

await main()
