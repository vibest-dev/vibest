// A walk through projects beside each other, in the running client with a vibestd and a herdr-core of its own.
import { mkdirSync } from "node:fs"
import { Slot, until } from "./acceptance/src/slot.ts"

const root = process.cwd()
const out = root + "/walk-out"
mkdirSync(out, { recursive: true })
const slot = new Slot("split")
const socket = "/tmp/split-desk.sock"
const NAMES = ["shop", "docs", "market", "notes"]
let failed = 0
const check = (ok: unknown, what: string) => {
  if (!ok) failed++
  console.log((ok ? "PASS " : "FAIL ") + what)
}
async function run(argv: string[], env = {}) {
  const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } })
  const [text, err, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { text, err, status }
}
async function inspect(...args: string[]) {
  const { text, err, status } = await run(["rune", "inspect", args[0]!, "--socket", socket, "--compact", ...args.slice(1)])
  if (status) throw new Error(args.join(" ").slice(0, 200) + ": " + err.slice(0, 400) + text.slice(0, 400))
  return text
}
type Rect = [number, number, number, number]
const elements = async (): Promise<{ key?: string; rect: Rect; focused?: boolean }[]> => JSON.parse(await inspect("tree")).tree.elements
const input = async (...events: object[]) => {
  await inspect("input", JSON.stringify(events))
  await Bun.sleep(800)
}
let desktop: ReturnType<typeof Bun.spawn> | undefined
async function open(theme: string) {
  desktop = Bun.spawn(
    [root + "/packages/desktop/target/debug/vibest-desktop", "--realtime", "--scale", "2", "--inspect-socket", socket, "--size", "1600x900", "--theme", theme],
    { cwd: slot.work, env: slot.env(), stdout: Bun.file(out + "/client.log"), stderr: Bun.file(out + "/client-err.log") },
  )
  await until("the window", async () => elements().then((all) => all.length > 20, () => false), 60_000)
  await Bun.sleep(3000)
}
async function close() {
  desktop?.kill()
  await desktop?.exited
  desktop = undefined
}
/** projects.py, which is the same walk on a Mac. */
async function walk(...args: string[]) {
  const { text, err, status } = await run(["python3", "-I", root + "/projects.py", ...args], { SOCK: socket, SHOTS: out, LEFT: out + "/left.json" })
  console.log(text + err)
  if (status || !text.includes("PASS") || text.includes("FAIL")) failed++
}

let model: Awaited<ReturnType<typeof slot.liveModel>> | undefined
try {
  await slot.make()
  for (const name of NAMES) await slot.fixtureRepository(name, "# " + name)
  model = await slot.liveModel()
  await slot.start()
  for (const name of NAMES) await slot.vibest(slot.repo(name), ["project", "add"])
  const running = async (name: string) => (await slot.json<any>(slot.repo(name), ["ls"])).data.filter((each: any) => each.state === "open").length
  for (const name of ["shop", "shop", "docs", "market"]) {
    const before = await running(name)
    await slot.vibest(slot.repo(name), ["--harness", "pi", "--runtime", "hc", "--detach"], 90_000)
    await until("a session in " + name, async () => (await running(name)) > before, 90_000)
  }
  await open("light")
  await walk(NAMES.join(","))
  check((await running("docs")) === 1 && (await running("market")) === 1, "the sessions of projects that were taken out go on")

  // Its own plus, and a terminal that is typed into.
  const all = await elements()
  const shop = all.find((each) => each.key?.startsWith("project-pane-") && each.key.endsWith("/shop"))!.rect
  const plus = all.filter((each) => each.key === "new-session")
  check(plus.length === all.filter((each) => each.key?.startsWith("project-pane-")).length, "each project has a plus: " + plus.length)
  const own = plus.find(({ rect: [x, y] }) => x >= shop[0] && x < shop[0] + shop[2] && y >= shop[1] && y < shop[1] + shop[3])!.rect
  await input({ type: "tap", x: own[0] + own[2] / 2, y: own[1] + own[3] / 2 })
  await inspect("snap", out + "/plus-of-shop.png")
  await input({ type: "tap", key: "new-terminal" })
  await Bun.sleep(2500)
  await input({ type: "type", text: "pwd > typed.txt" })
  await input({ type: "key", name: "Enter" })
  await until("what was typed", async () => (await Bun.file(slot.repo("shop") + "/typed.txt").text().catch(() => "")).includes("/shop"), 10_000).then(
    () => check(true, "a terminal of its plus opens in shop and has the keyboard"),
    (error) => check(false, String(error)),
  )
  await inspect("snap", out + "/terminal-of-shop.png")

  await close()
  await Bun.write(out + "/state.json", Bun.file(slot.vibestHome + "/desktop/state.json"))
  await open("dark")
  await walk("again", out + "/left.json")
} catch (error) {
  check(false, "stopped: " + String(error))
  await inspect("snap", out + "/stopped.png").catch(() => {})
  await inspect("tree").then((text) => Bun.write(out + "/stopped.json", text), () => {})
} finally {
  await close()
  model?.stop()
  await slot.remove().catch((error) => console.log("slot:", String(error).slice(0, 300)))
}
process.exit(failed ? 1 : 0)
