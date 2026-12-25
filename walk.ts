// A walk through projects beside each other, in the running client with a vibestd and a herdr-core of its own.
import { mkdirSync } from "node:fs"
import { Slot, until } from "./acceptance/src/slot.ts"

const root = process.cwd()
const out = root + "/walk-out"
const mac = process.platform === "darwin"
const SIZE = process.env.WALK_SIZE ?? "1600x900"
mkdirSync(out, { recursive: true })
const slot = new Slot("split")
const socket = "/tmp/split-desk.sock"
const results: string[] = []
let failed = 0
const check = (ok: unknown, what: string) => {
  if (!ok) failed++
  results.push((ok ? "ok    " : "FAULT ") + what)
  console.log(results.at(-1))
}
async function inspect(...args: string[]) {
  const proc = Bun.spawn(["rune", "inspect", args[0], "--socket", socket, ...args.slice(1)], { stdout: "pipe", stderr: "pipe" })
  const [text, err, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (status) throw new Error(args.join(" ").slice(0, 200) + ": " + err.slice(0, 400) + text.slice(0, 400))
  return text
}
type Rect = [number, number, number, number]
type Found = { key?: string; rect: Rect; text?: string; focused?: boolean }
const tree = async () => {
  const data = JSON.parse(await inspect("tree", "--compact"))
  return data.tree ?? data.result?.tree ?? data.result ?? data
}
const elements = async (): Promise<Found[]> => (await tree()).elements
const names = (node: any): any[] => [node, ...(node?.children ?? []).flatMap(names)]
const input = async (...events: object[]) => {
  await inspect("input", "--compact", JSON.stringify(events))
  await Bun.sleep(450)
}
const tap = (key: string) => input({ type: "tap", key })
let shots = 0
const snap = async (label: string) => {
  const name = String(++shots).padStart(2, "0") + "-" + label
  await inspect("snap", out + "/" + name + ".png")
  const all = await tree()
  await Bun.write(out + "/" + name + ".json", JSON.stringify(all))
  if (all.warnings?.length) check(false, name + " warns: " + JSON.stringify(all.warnings).slice(0, 300))
}
const at = async (key: string) => (await elements()).find((each) => each.key === key)?.rect
const middle = ([x, y, w, h]: Rect) => ({ x: x + w / 2, y: y + h / 2 })
const near = (a: number, b: number, by = 2) => Math.abs(a - b) <= by

let model: Awaited<ReturnType<typeof slot.liveModel>> | undefined
let desktop: ReturnType<typeof Bun.spawn> | undefined
async function open(theme: string) {
  const args = mac ? [] : ["--realtime", "--scale", "2"]
  desktop = Bun.spawn(
    [root + "/packages/desktop/target/debug/vibest-desktop", ...args, "--inspect-socket", socket, "--size", SIZE, "--theme", theme],
    { cwd: slot.work, env: slot.env(), stdout: Bun.file(out + "/client.log"), stderr: Bun.file(out + "/client-err.log") },
  )
  await until("the window", async () => tree().then((all) => all.elements.length > 20, () => false), 40_000)
  await Bun.sleep(2500)
}
async function close() {
  if (!desktop) return
  desktop.kill()
  await desktop.exited
  desktop = undefined
}

const keys: Record<string, string> = {}
const label = (key: string) => Object.entries(keys).find(([, each]) => each === key)?.[0] ?? key
const PANE = "project-pane-"
/** Where each project on screen is, by its name. */
const shown = async () => {
  const found: Record<string, Rect> = {}
  for (const each of await elements()) if (each.key?.startsWith(PANE)) found[label(each.key.slice(PANE.length))] = each.rect
  return found
}
const panelOf = async () => {
  const each = (await elements()).find((one) => one.key?.startsWith("panel-of-"))
  return each?.key ? label(each.key.slice("panel-of-".length)) : undefined
}
const same = (a: Record<string, Rect>, b: Record<string, Rect>, by = 2) =>
  Object.keys(a).sort().join() === Object.keys(b).sort().join() && Object.keys(a).every((key) => a[key]!.every((n, i) => near(n, b[key]![i]!, by)))
const told = (all: Record<string, Rect>) => Object.entries(all).map(([name, rect]) => name + " " + rect.map(Math.round).join(",")).join(" | ")

type Where = "left" | "right" | "above" | "below" | "middle"
const place = ([x, y, w, h]: Rect, where: Where) => ({
  x: x + w * ({ left: 0.08, right: 0.92 } as Record<string, number>)[where]! || x + w / 2,
  y: y + h * ({ above: 0.1, below: 0.9 } as Record<string, number>)[where]! || y + h / 2,
})
/** Drags what has this key to a place of a project, and says what the shade there promises. */
async function drag(key: string, onto: string, where: Where, end: "drop" | "escape" | string = "drop") {
  const from = middle((await at(key))!)
  const to = place((await shown())[onto]!, where)
  await input({ type: "down", ...from })
  await input({ type: "move", x: from.x + 6, y: from.y + 3 }, { t: 0.1, type: "move", x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, { t: 0.2, type: "move", ...to })
  const all = await tree()
  const shade = all.elements.find((each: Found) => each.key === "drop")
  const words = names(all.accessibility).find((each) => each.key === "drop")?.name
  if (end !== "drop" && end !== "escape") await snap(end)
  if (end === "escape") await input({ type: "key", name: "Escape" })
  await input({ type: "up", ...to })
  await Bun.sleep(300)
  return { words: words as string | undefined, shade: shade?.rect as Rect | undefined }
}
const row = (name: string) => "project-" + keys[name]
const title = (name: string) => "project-name-" + keys[name]

try {
  await slot.make()
  for (const name of ["shop", "docs", "market", "notes"]) await slot.fixtureRepository(name, "# " + name)
  model = await slot.liveModel()
  await slot.start()
  for (const name of ["shop", "docs", "market", "notes"]) await slot.vibest(slot.repo(name), ["project", "add"])
  for (const name of ["shop", "shop", "docs", "market"]) {
    const opened = await slot.vibest(slot.repo(name), ["--harness", "pi", "--runtime", "hc", "--detach"], 90_000)
    const id = opened.match(/ses_[0-9A-Za-z]{26}/)![0]
    await until("a session in " + name, async () => (await slot.json<any>(slot.repo(name), ["ls"])).data.some((s: any) => s.sessionId === id && s.state === "open"), 90_000)
  }
  await Bun.$`mkdir -p ${slot.home} && echo "PS1='%1~ %# '" >> ${slot.home}/.zshrc`

  await open("light")
  const all = await tree()
  console.log("the window is", all.viewport, "at", all.scale)
  for (const name of ["shop", "docs", "market", "notes"]) {
    const found = names(all.accessibility).find((each) => /^project-(?!name|pane|out|zoom|edge|menu)/.test(each.key ?? "") && String(each.name ?? "").startsWith(name))
    if (!found) throw new Error("no row of " + name + " in " + JSON.stringify(names(all.accessibility).map((each) => [each.key, each.name]).filter(([key]) => key?.startsWith?.("project"))))
    keys[name] = found.key.slice("project-".length)
  }
  console.log(keys)

  // One project, as before.
  await tap(row("shop"))
  await snap("one-project")
  const alone = await shown()
  const aloneEdge = (await at("panel-edge"))?.[0]
  check(Object.keys(alone).join() === "shop" && !(await at(title("shop"))), "a project alone has no name over its tabs")

  // From the sidebar to the four sides.
  let drop = await drag(row("docs"), "shop", "right", "drag-to-the-right")
  let now = await shown()
  check(drop.words === "Open beside", "the shade says: " + drop.words)
  check(drop.shade && near(drop.shade[2], alone.shop![2] / 2, 8), "the shade covers half of shop: " + drop.shade?.map(Math.round))
  check(now.docs && now.shop && now.docs[0] > now.shop[0] && near(now.docs[1], now.shop[1]), "docs on the right of shop: " + told(now))
  check(near(now.docs![0] - now.shop![0] - now.shop![2], 6, 0.6), "a gap of 6 between them")
  check((await panelOf()) === "docs", "the right side is of docs, which is in use")
  const panel = (await at("panel"))!
  const room = now.docs![0] + now.docs![2] - now.shop![0]
  check((now.shop![2] >= 390 && now.docs![2] >= 390) || panel[2] < 410, "room of two: " + Math.round(room) + ", the panel " + Math.round(panel[2]))
  await snap("docs-on-the-right")
  await drag(row("market"), "docs", "below", "drag-below")
  now = await shown()
  check(now.market && near(now.market[0], now.docs![0]) && now.market[1] > now.docs![1] && near(now.shop![3], now.docs![3] + now.market[3] + 6, 3), "market below docs, shop as high as both: " + told(now))
  await drag(row("notes"), "shop", "above")
  now = await shown()
  check(now.notes && near(now.notes[0], now.shop![0]) && now.notes[1] < now.shop![1], "notes above shop: " + told(now))
  await snap("four-projects")

  // Moved by the name.
  await drag(title("notes"), "docs", "left", "move-by-the-name")
  now = await shown()
  check(now.notes![0] < now.docs![0] && near(now.notes![1], now.docs![1]) && Object.keys(now).length === 4, "notes moved to the left of docs: " + told(now))
  const before = now
  drop = await drag(title("shop"), "market", "middle")
  now = await shown()
  check(drop.words === "Change places" && now.shop!.every((n, i) => near(n, before.market![i]!)) && now.market!.every((n, i) => near(n, before.shop![i]!)), drop.words + ", shop and market did: " + told(now))
  await snap("changed-places")

  // Escape ends a drag.
  await drag(title("shop"), "docs", "right", "escape")
  check(same(now, await shown(), 0.6) && !(await at("drop")), "Escape ends a drag without a change")

  // Taken out by the x; its session goes on.
  const openBefore = (await slot.json<any>(slot.repo("shop"), ["ls"])).data.length
  await tap("project-out-" + keys.notes)
  now = await shown()
  check(!now.notes && Object.keys(now).length === 3, "notes is taken out: " + told(now))
  await tap("project-out-" + keys.market)
  check((await slot.json<any>(slot.repo("market"), ["ls"])).data.some((s: any) => s.state === "open") && openBefore > 0, "the session of market goes on")
  now = await shown()

  // In the middle it takes the place.
  drop = await drag(row("market"), "docs", "middle", "instead")
  let next = await shown()
  check(drop.words === "Open instead" && !next.docs && next.market!.every((n, i) => near(n, now.docs![i]!)), drop.words + ", market did: " + told(next))
  await drag(row("docs"), "market", "right")
  now = await shown()

  // One in use, by a press in it.
  for (const name of ["shop", "docs", "market"]) {
    const [x, y, w, h] = (await shown())[name]!
    await input({ type: "tap", x: x + w / 2, y: y + h * 0.6 })
    check((await panelOf()) === name, "a click in " + name + " makes the right side its own")
    check(same(now, await shown(), 0.6), "nothing moves by that")
  }
  const [px, py, pw, ph] = (await at("panel"))!
  await input({ type: "tap", x: px + pw / 2, y: py + ph * 0.8 })
  check((await panelOf()) === "market", "a click at the right leaves the project in use")

  // The keyboard goes where the click was.
  for (const name of ["docs", "shop"]) {
    const [x, y, w, h] = (await shown())[name]!
    await input({ type: "tap", x: x + w / 2, y: y + h * 0.6 })
    const focus = (await elements()).find((each) => each.focused)
    const inside = focus && focus.rect[0] >= x - 1 && focus.rect[0] + focus.rect[2] <= x + w + 1 && focus.rect[1] >= y - 1
    check(inside, "after a click in " + name + " the keyboard is in " + focus?.key)
  }

  // Dividers.
  const line = (await elements()).find((each) => each.key?.startsWith("project-edge-"))!
  const start = middle(line.rect)
  const tall = line.rect[3] > line.rect[2]
  await input({ type: "drag", x: start.x, y: start.y, dx: tall ? 70 : 0, dy: tall ? 0 : 70, dur: 0.3 })
  next = await shown()
  check(!same(now, next) && Object.keys(next).length === 3, "a divider is dragged: " + told(next))
  await snap("divider-dragged")
  now = next

  // Maximize and restore.
  await tap("project-zoom-" + keys.docs)
  next = await shown()
  check(Object.keys(next).join() === "docs", "docs is maximized: " + told(next))
  await snap("maximized")
  await tap("project-zoom-" + keys.docs)
  check(same(now, await shown(), 0.6), "and restored")

  // The line between left and right.
  const lineAt = (await at("panel-edge"))![0]
  await input({ type: "drag", key: "panel-edge", dx: -60, dur: 0.3 })
  const moved = (await at("panel-edge"))![0]
  check(near(moved, lineAt - 60, 4), "the line between left and right is dragged: " + lineAt + " to " + moved)
  now = await shown()
  await tap(title("shop"))
  check(near((await at("panel-edge"))![0], moved, 1), "it stays when another project is in use")
  await tap(row("notes"))
  next = await shown()
  check(Object.keys(next).join() === "notes", "a project that is not on screen shows alone: " + told(next))
  check(aloneEdge === undefined || near((await at("panel-edge"))![0], aloneEdge, 1), "with the line that a project alone had")
  await snap("notes-alone")
  await tap(row("docs"))
  check(same(now, await shown(), 0.6) && (await panelOf()) === "docs", "the others come back as they were, docs in use: " + told(await shown()))

  // The menu.
  await input({ type: "secondary-click", key: row("notes") })
  await snap("menu")
  await tap("project-menu-below")
  next = await shown()
  check(next.notes && next.notes[1] > next.docs![1] && near(next.notes[0], next.docs![0]), "Open below: " + told(next))
  await tap("project-out-" + keys.notes)
  check((await panelOf()) !== undefined && (await panelOf()) !== "notes", "after that the project used before is in use: " + (await panelOf()))
  await tap(row("docs"))

  // Its own tabs and its own plus.
  const plus = (await elements()).filter((each) => each.key === "new-session")
  check(plus.length === 3, "a plus for each project: " + plus.length)
  const shopAt = (await shown()).shop!
  const own = plus.find((each) => each.rect[0] >= shopAt[0] && each.rect[0] < shopAt[0] + shopAt[2] && each.rect[1] >= shopAt[1] && each.rect[1] < shopAt[1] + shopAt[3])!
  await input({ type: "tap", ...middle(own.rect) })
  await snap("plus-of-shop")
  await tap("new-terminal")
  await Bun.sleep(1500)
  check((await panelOf()) === "shop", "the plus of shop is about shop")
  await input({ type: "type", text: "pwd" })
  await input({ type: "key", name: "Enter" })
  await Bun.sleep(800)
  await snap("terminal-of-shop")
  now = await shown()

  // After a restart, light and dark.
  await close()
  const saved = JSON.parse(await Bun.file(slot.vibestHome + "/desktop/state.json").text())
  await Bun.write(out + "/state.json", JSON.stringify(saved, null, 2))
  await open("dark")
  check(same(now, await shown(), 1), "the same after a restart: " + told(await shown()))
  check((await panelOf()) === "shop", "and shop still in use")
  await snap("dark-after-a-restart")
  await drag(title("market"), "shop", "below", "dark-drag")
  await snap("dark-moved")
  await input({ type: "secondary-click", key: row("notes") })
  await snap("dark-menu")
  await input({ type: "key", name: "Escape" })
  if (process.env.WALK_AFTER) await (await import(process.env.WALK_AFTER)).default({ slot, input, tap, shown, keys, at, title, row, snap, elements, close, open, drag, check, desktop: () => desktop })
} catch (error) {
  check(false, "stopped: " + String(error))
  try { await snap("stopped") } catch {}
} finally {
  await close()
  await Bun.write(out + "/results.txt", results.join("\n") + "\n")
  model?.stop()
  await slot.remove().catch((error) => console.log("slot:", String(error).slice(0, 300)))
}
process.exit(failed ? 1 : 0)
