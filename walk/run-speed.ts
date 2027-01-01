import fs from "node:fs/promises"
import path from "node:path"

import { Slot } from "../acceptance/src/slot.ts"

type SizeInfo = {
  app_bytes: number
  app_kib: number
  binary_bytes: number
  zip_bytes: number
  commit: string
  rune_rev: string
  target: string
}

type StartSample = {
  raw: string
  pid: number | null
  window_ms: number
  terminal_ms: number
  letter_ms: number
  complete_ms: number
}

type RestSample = {
  what?: string
  app_cpu_pct?: number
  windowserver_cpu_pct?: number
  footprint_mb?: number | null
  footprint_peak_mb?: number | null
  rss_mb?: number
  raw?: string
  window: string
}

type SeenSample = {
  raw: string
  seen_n: number
  seen_total: number
  seen_median_ms: number
  seen_p95_ms: number
  seen_worst_ms: number
  window: string
  heard_n: number
  heard_total: number
  heard_median_ms: number
  heard_p95_ms: number
  heard_worst_ms: number
}

type SpeedResults = {
  machine: string
  window_target: string
  rounds: number
  typing_keys: number
  typing_gap_ms: number
  size: { old: SizeInfo; new: SizeInfo }
  start: { old: Array<StartSample>; new: Array<StartSample> }
  rest: { old: Array<RestSample>; new: Array<RestSample> }
  typing_quiet: { old: Array<SeenSample>; new: Array<SeenSample> }
  typing_busy: { old: Array<SeenSample>; new: Array<SeenSample> }
}

const oldApp = process.argv[2]
const newApp = process.argv[3]

if (!oldApp || !newApp) {
  console.error("usage: bun walk/run-speed.ts <old Vibest.app> <new Vibest.app>")
  process.exit(2)
}

const root = path.resolve(import.meta.dirname, "..")
const walkDir = path.join(root, "walk")
const outDir = path.join(walkDir, "out")
const shotsDir = path.join(outDir, "speed-shots")
const speedTmp = "/tmp/speed"

await fs.mkdir(shotsDir, { recursive: true })

await fs.mkdir(path.join(speedTmp, "lines"), { recursive: true })

const X = 20
const Y = 40
const WD = 1400
const HT = 840
const ROUNDS = 3
const TYPING_KEYS = 30
const TYPING_GAP_MS = 1000
const apps: Record<"old" | "new", string> = { old: oldApp, new: newApp }

const exec = async (argv: Array<string>, env?: Record<string, string>) => {
  const p = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", env })
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()]
  const code = await p.exited

  return { code, stdout, stderr }
}

const must = async (argv: Array<string>, env?: Record<string, string>) => {
  const r = await exec(argv, env)

  if (r.code !== 0) {
    throw new Error(`${argv.join(" ")} failed (${r.code}): ${r.stderr.slice(0, 500)} ${r.stdout.slice(0, 300)}`)
  }

  return r.stdout
}

const speedCmd = (...args: Array<string | number>) => must([path.join(walkDir, "speed"), ...args.map(String)])
const handCmd = (...args: Array<string | number>) => must([path.join(walkDir, "hand"), ...args.map(String)])

const findVibestPid = async (): Promise<number | null> => {
  const r = await exec(["pgrep", "-f", "Vibest.app/Contents/MacOS/"])
  const first = r.stdout.trim().split("\n").find(Boolean)

  return first ? Number(first) : null
}

const shutVibest = async () => {
  for (let attempt = 0; attempt < 2; attempt++) {
    const pid = await findVibestPid()

    if (!pid) return

    await handCmd("front", pid).catch(() => {})
    await Bun.sleep(200)
    await speedCmd("keys", "cmd+12").catch(() => {})

    for (let i = 0; i < 24; i++) {
      const still = await exec(["kill", "-0", String(pid)])

      if (still.code !== 0) break

      await Bun.sleep(250)
    }

    await exec(["kill", String(pid)])
    await Bun.sleep(400)
  }
}

const launchApp = async (appPath: string, envFile: string, extraArgs: Array<string> = []) => {
  await shutVibest()

  const lines = (await fs.readFile(envFile, "utf8")).split("\n").filter(Boolean)
  const openArgs = ["open", "-n", "-a", appPath]

  for (const line of lines) openArgs.push("--env", line)

  if (extraArgs.length > 0) openArgs.push("--args", ...extraArgs)

  await must(openArgs)

  let pid: number | null = null

  for (let i = 0; i < 120; i++) {
    pid = await findVibestPid()

    if (pid) {
      const w = await exec([path.join(walkDir, "speed"), "window", String(pid)])

      if (w.code === 0 && w.stdout.trim()) break
    }

    await Bun.sleep(150)
  }

  if (!pid) throw new Error(`Vibest failed to open: ${appPath}`)

  await Bun.sleep(1500)
  await handCmd("front", pid)
  await speedCmd("place", pid, X, Y, WD, HT)
  await Bun.sleep(800)

  const win = (await speedCmd("window", pid)).trim()

  return { pid, win }
}

const median = (nums: Array<number>) => {
  const valid = nums.filter((n) => Number.isFinite(n)).sort((a, b) => a - b)

  if (valid.length === 0) return Number.NaN

  return valid[Math.floor(valid.length / 2)]!
}

const order = (round: number): Array<"old" | "new"> => (round % 2 === 1 ? ["old", "new"] : ["new", "old"])
const slot = new Slot("speed", path.join(await fs.realpath("/tmp"), "dg"))

const hcList = async (env: Record<string, string>): Promise<Array<string>> => {
  const out = await must(["hc", "ls", "--json"], env)
  const parsed: Array<{ address: string }> | { terminals: Array<{ address: string }> } = JSON.parse(out)
  const items = Array.isArray(parsed) ? parsed : (parsed.terminals ?? [])

  return items.map((t) => t.address)
}

const killAllTerminals = async (env: Record<string, string>) => {
  for (const addr of await hcList(env)) {
    await exec(["hc", "kill", addr], env)
  }

  await Bun.sleep(400)
}

const spawnBenchTerminal = async (env: Record<string, string>, projectId: string, cwd: string, argv: Array<string>) => {
  const out = await must(
    [
      "hc",
      "run",
      "--bg",
      "--keep",
      "--no-parent",
      "--no-notify",
      "--cwd",
      cwd,
      "--label",
      "vibest.runtime=hc",
      "--label",
      `vibest.project=${projectId}`,
      "--label",
      `herdr.space=vibest-${projectId}`,
      "--",
      ...argv,
    ],
    env,
  )

  const parsed: { address: string } = JSON.parse(out)

  return parsed.address
}

const saveWarmState = async (envFile: string, stateDest: string, vibestHome: string) => {
  const sock = "/tmp/speed-warm.sock"

  await fs.rm(sock, { force: true })

  const { pid } = await launchApp(oldApp, envFile, ["--inspect-socket", sock])

  await Bun.sleep(2500)
  await must([
    "python3",
    "-c",
    `
import json, socket, subprocess, time
sock = ${JSON.stringify(sock)}
hand = ${JSON.stringify(path.join(walkDir, "hand"))}
pid = ${pid}
def ask(m, **p):
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(20); s.connect(sock)
        s.sendall((json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}) + "\\n").encode())
        return json.loads(s.makefile().readline())["result"]
win = json.loads(subprocess.check_output([hand, "window", str(pid)], text=True))
def click_key(key):
    els = ask("tree").get("tree", {}).get("elements", [])
    hit = next((e for e in els if (e.get("key") or "") == key or (key.endswith("*") and (e.get("key") or "").startswith(key[:-1]))), None)
    if not hit or not hit.get("rect"): return False
    x, y, w, h = hit["rect"]
    subprocess.run([${JSON.stringify(path.join(walkDir, "speed"))}, "click", str(win[0] + x + w/2), str(win[1] + y + h/2)], check=True)
    time.sleep(0.8)
    return True
for _ in range(20):
    els = ask("tree").get("tree", {}).get("elements", [])
    if any((e.get("key") or "").startswith("project-") for e in els): break
    time.sleep(0.4)
click_key("project-*")
time.sleep(1.0)
els = ask("tree").get("tree", {}).get("elements", [])
if any(e.get("key") == "panel-bar" for e in els):
    click_key("toggle-panel")
    time.sleep(0.8)
`,
  ])
  await Bun.sleep(1500)
  await shutVibest()

  const statePath = path.join(vibestHome, "desktop/state.json")

  await must([
    "python3",
    "-c",
    `
import json
p = ${JSON.stringify(statePath)}
d = json.load(open(p))
d["panelMode"] = "hidden"
d["window"] = {"x": ${X}, "y": ${Y}, "width": ${WD}, "height": ${HT}, "fullScreen": False, "display": None}
s = json.dumps(d, indent=2)
open(p, "w").write(s)
open(${JSON.stringify(stateDest)}, "w").write(s)
`,
  ])
}

const totalPrinterLines = async () => {
  const files = await fs.readdir(path.join(speedTmp, "lines")).catch(() => [])
  let sum = 0

  for (const f of files) {
    const n = Number((await fs.readFile(path.join(speedTmp, "lines", f), "utf8").catch(() => "0")).trim())

    if (Number.isFinite(n)) sum += n
  }

  return sum
}

const parseStart = (out: string): StartSample => {
  const m =
    /START pid (\d+): window ([0-9.nan]+) ms, terminal ([0-9.nan]+), letter ([0-9.nan]+), complete ([0-9.nan]+)/i.exec(
      out,
    )

  return {
    raw: out.trim(),
    pid: m ? Number(m[1]) : null,
    window_ms: m ? Number(m[2]) : Number.NaN,
    terminal_ms: m ? Number(m[3]) : Number.NaN,
    letter_ms: m ? Number(m[4]) : Number.NaN,
    complete_ms: m ? Number(m[5]) : Number.NaN,
  }
}

const parseSeen = (out: string): SeenSample => {
  const seen = /SEEN (\d+) of (\d+): middle ([0-9.]+) ms, 95th ([0-9.]+), worst ([0-9.]+) \| window (\d+)x(\d+)/.exec(
    out,
  )

  const heard = /HEARD (\d+) of (\d+)(?:: middle ([0-9.]+) ms, 95th ([0-9.]+), worst ([0-9.]+))?/.exec(out)

  return {
    raw: out.trim(),
    seen_n: seen ? Number(seen[1]) : 0,
    seen_total: seen ? Number(seen[2]) : TYPING_KEYS,
    seen_median_ms: seen ? Number(seen[3]) : Number.NaN,
    seen_p95_ms: seen ? Number(seen[4]) : Number.NaN,
    seen_worst_ms: seen ? Number(seen[5]) : Number.NaN,
    window: seen ? `${seen[6]}x${seen[7]}` : "unknown",
    heard_n: heard ? Number(heard[1]) : 0,
    heard_total: heard ? Number(heard[2]) : TYPING_KEYS,
    heard_median_ms: heard?.[3] ? Number(heard[3]) : Number.NaN,
    heard_p95_ms: heard?.[4] ? Number(heard[4]) : Number.NaN,
    heard_worst_ms: heard?.[5] ? Number(heard[5]) : Number.NaN,
  }
}

const sizeOld: SizeInfo = JSON.parse(await fs.readFile(path.join(outDir, "size-old.json"), "utf8"))
const sizeNew: SizeInfo = JSON.parse(await fs.readFile(path.join(outDir, "size-new.json"), "utf8"))

const results: SpeedResults = {
  machine: (await must(["sw_vers", "-productVersion"])).trim() + " " + (await must(["uname", "-m"])).trim(),
  window_target: `${X} ${Y} ${WD} ${HT}`,
  rounds: ROUNDS,
  typing_keys: TYPING_KEYS,
  typing_gap_ms: TYPING_GAP_MS,
  size: { old: sizeOld, new: sizeNew },
  start: { old: [], new: [] },
  rest: { old: [], new: [] },
  typing_quiet: { old: [], new: [] },
  typing_busy: { old: [], new: [] },
}

try {
  await slot.make()

  const bin = path.join(slot.work, "bin")

  await fs.mkdir(bin, { recursive: true })

  const hcPath = Bun.which("hc")

  if (!hcPath) throw new Error("missing hc")

  await fs.symlink(await fs.realpath(hcPath), path.join(bin, "hc"))
  process.env.PATH = `${bin}:${process.env.PATH}`

  for (const name of [".zshenv", ".zprofile", ".zshrc", ".bash_env"]) {
    await fs.writeFile(path.join(slot.home, name), `export PATH="${slot.env().PATH}"\nexport PS1='bench %# '\n`)
  }

  const benchDir = await slot.fixtureRepository("bench", "# Bench\n")

  await slot.ok(benchDir, ["git", "remote", "add", "origin", "https://github.com/me/bench.git"])
  await slot.start()
  await slot.vibest(benchDir, ["project", "add"])

  const listed = await slot.json<{ data: Array<{ projectId: string; directory: string }> }>(benchDir, ["project", "ls"])
  const projectId = listed.data.find((p) => p.directory.endsWith("/bench"))?.projectId

  if (!projectId) throw new Error(`bench project not found in ${JSON.stringify(listed)}`)

  const env = slot.env()
  const envFile = path.join(speedTmp, "env")

  await fs.writeFile(
    envFile,
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n",
  )

  const statePath = path.join(env.VIBEST_HOME!, "desktop/state.json")
  const echoState = path.join(speedTmp, "state-echo.json")
  const restState = path.join(speedTmp, "state-rest.json")

  console.log("--- Speed 1/3: Startup time ---")
  await killAllTerminals(env)
  await spawnBenchTerminal(env, projectId, benchDir, ["python3", "-I", path.join(walkDir, "echo.py"), "50000"])
  await Bun.sleep(2500)
  await saveWarmState(envFile, echoState, env.VIBEST_HOME!)

  for (let r = 1; r <= ROUNDS; r++) {
    for (const which of order(r)) {
      await shutVibest()
      await fs.copyFile(echoState, statePath)
      await fs.writeFile(path.join(speedTmp, "heard.txt"), "")

      const out = await speedCmd("start", apps[which], envFile, X, Y, WD, HT)

      console.log(`[start r${r} ${which}] ${out.trim()}`)
      results.start[which].push(parseStart(out))
      await shutVibest()
    }
  }

  console.log("--- Speed 2/3: Memory and CPU at rest ---")
  await killAllTerminals(env)
  await spawnBenchTerminal(env, projectId, benchDir, ["/bin/zsh", "-i"])
  await Bun.sleep(1500)
  await saveWarmState(envFile, restState, env.VIBEST_HOME!)

  for (let r = 1; r <= ROUNDS; r++) {
    for (const which of order(r)) {
      await fs.copyFile(restState, statePath)

      const { pid, win } = await launchApp(apps[which], envFile)

      await Bun.sleep(10_000)

      const out = await must(["python3", "-I", path.join(walkDir, "use.py"), "at rest, in view", "20", String(pid)])

      console.log(`[rest r${r} ${which}] window=${win} ${out.trim()}`)

      const jsonLine = out.split("\n").find((l) => l.startsWith("USE_JSON "))
      const parsed: Omit<RestSample, "window"> = jsonLine ? JSON.parse(jsonLine.slice(9)) : { raw: out.trim() }

      results.rest[which].push({ ...parsed, window: win })
      await shutVibest()
    }
  }

  console.log("--- Speed 3/3: Terminal typing latency (quiet & beside 1 busy printer) ---")
  await killAllTerminals(env)

  const echoAddr = await spawnBenchTerminal(env, projectId, benchDir, [
    "python3",
    "-I",
    path.join(walkDir, "echo.py"),
    "50000",
  ])

  await Bun.sleep(2500)
  await saveWarmState(envFile, echoState, env.VIBEST_HOME!)

  for (let r = 1; r <= ROUNDS; r++) {
    for (const which of order(r)) {
      for (const addr of await hcList(env)) {
        if (addr !== echoAddr) await exec(["hc", "kill", addr], env)
      }

      for (const f of await fs.readdir(path.join(speedTmp, "lines")).catch(() => [])) {
        await fs.rm(path.join(speedTmp, "lines", f), { force: true })
      }

      await fs.copyFile(echoState, statePath)

      const { pid, win } = await launchApp(apps[which], envFile)

      await speedCmd("click", X + 520, Y + 420)
      await Bun.sleep(1500)

      if (r === 1) {
        await must(["screencapture", "-x", `-R${X},${Y},${WD},${HT}`, path.join(shotsDir, `quiet-${which}-r1.png`)])
      }

      await fs.writeFile(path.join(speedTmp, "heard.txt"), "")

      const quietOut = await speedCmd("seen", pid, TYPING_KEYS, TYPING_GAP_MS)

      console.log(`[quiet r${r} ${which}] window=${win}\n${quietOut.trim()}`)
      results.typing_quiet[which].push(parseSeen(quietOut))

      const beforeAddrs = new Set(await hcList(env))

      await handCmd("menu", pid, "File", "Split right")

      let printerAddr: string | undefined

      for (let i = 0; i < 20; i++) {
        await Bun.sleep(300)
        printerAddr = (await hcList(env)).find((a) => !beforeAddrs.has(a))

        if (printerAddr) break
      }

      if (!printerAddr) throw new Error(`Split right did not create a second terminal (${which} r${r})`)

      await Bun.sleep(1000)
      await must(["hc", "send", printerAddr, `exec python3 -I ${path.join(walkDir, "printer.py")}`], env)
      await Bun.sleep(3500)

      const l1 = await totalPrinterLines()

      await Bun.sleep(3000)

      const l2 = await totalPrinterLines()
      const rate = Math.round((l2 - l1) / 3)

      console.log(`[busy r${r} ${which}] printer=${printerAddr} rate=${rate} lines/s`)
      await speedCmd("click", X + 420, Y + 420)
      await Bun.sleep(1200)

      if (r === 1) {
        await must(["screencapture", "-x", `-R${X},${Y},${WD},${HT}`, path.join(shotsDir, `busy-${which}-r1.png`)])
      }

      await fs.writeFile(path.join(speedTmp, "heard.txt"), "")

      const busyOut = await speedCmd("seen", pid, TYPING_KEYS, TYPING_GAP_MS)

      console.log(`[busy r${r} ${which}] window=${win}\n${busyOut.trim()}`)
      results.typing_busy[which].push(parseSeen(busyOut))
      await shutVibest()
      await exec(["hc", "kill", printerAddr], env)
      await Bun.sleep(500)
    }
  }

  const fmt = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : "n/a")
  const mb = (b: number) => (b / (1024 * 1024)).toFixed(2)

  const summaryLines = [
    `# macOS Speed Comparison (${results.machine}, window ${results.window_target})`,
    "",
    "| Metric | Old (`541725757`) | New (`cce1a4789`) |",
    "| --- | --- | --- |",
    `| App bundle size (x64, uncompressed) | ${mb(results.size.old.app_bytes)} MiB (${results.size.old.app_bytes} B) | ${mb(results.size.new.app_bytes)} MiB (${results.size.new.app_bytes} B) |`,
    `| Binary size (\`vibest-desktop\`, x64) | ${mb(results.size.old.binary_bytes)} MiB | ${mb(results.size.new.binary_bytes)} MiB |`,
    `| Zip size (\`vibest-macos-x64.app.zip\`) | ${mb(results.size.old.zip_bytes)} MiB | ${mb(results.size.new.zip_bytes)} MiB |`,
    `| Startup: window stands (median of 3) | ${fmt(median(results.start.old.map((x) => x.window_ms)), 0)} ms (${results.start.old.map((x) => fmt(x.window_ms, 0)).join(", ")}) | ${fmt(median(results.start.new.map((x) => x.window_ms)), 0)} ms (${results.start.new.map((x) => fmt(x.window_ms, 0)).join(", ")}) |`,
    `| Startup: terminal ready / first letter (median of 3) | ${fmt(median(results.start.old.map((x) => x.terminal_ms)), 0)} / ${fmt(median(results.start.old.map((x) => x.letter_ms)), 0)} ms | ${fmt(median(results.start.new.map((x) => x.terminal_ms)), 0)} / ${fmt(median(results.start.new.map((x) => x.letter_ms)), 0)} ms |`,
    `| Memory at rest (phys_footprint, median of 3) | ${fmt(median(results.rest.old.map((x) => Number(x.footprint_mb))))} MB (runs: ${results.rest.old.map((x) => x.footprint_mb).join(", ")}) | ${fmt(median(results.rest.new.map((x) => Number(x.footprint_mb))))} MB (runs: ${results.rest.new.map((x) => x.footprint_mb).join(", ")}) |`,
    `| Processor at rest (app / WindowServer, median of 3) | ${fmt(median(results.rest.old.map((x) => Number(x.app_cpu_pct))))}% / ${fmt(median(results.rest.old.map((x) => Number(x.windowserver_cpu_pct))))}% | ${fmt(median(results.rest.new.map((x) => Number(x.app_cpu_pct))))}% / ${fmt(median(results.rest.new.map((x) => Number(x.windowserver_cpu_pct))))}% |`,
    `| Typing quiet — visible picture (median / p95 / worst, 3 runs) | ${fmt(median(results.typing_quiet.old.map((x) => x.seen_median_ms)))} / ${fmt(median(results.typing_quiet.old.map((x) => x.seen_p95_ms)))} / ${fmt(Math.max(...results.typing_quiet.old.map((x) => x.seen_worst_ms)))} ms (${results.typing_quiet.old.map((x) => `${x.seen_n}/${x.seen_total}`).join(", ")}) | ${fmt(median(results.typing_quiet.new.map((x) => x.seen_median_ms)))} / ${fmt(median(results.typing_quiet.new.map((x) => x.seen_p95_ms)))} / ${fmt(Math.max(...results.typing_quiet.new.map((x) => x.seen_worst_ms)))} ms (${results.typing_quiet.new.map((x) => `${x.seen_n}/${x.seen_total}`).join(", ")}) |`,
    `| Typing quiet — program received (median of 3) | ${fmt(median(results.typing_quiet.old.map((x) => x.heard_median_ms)))} ms | ${fmt(median(results.typing_quiet.new.map((x) => x.heard_median_ms)))} ms |`,
    `| Typing beside 1 busy printer — visible picture (median / p95 / worst, 3 runs) | ${fmt(median(results.typing_busy.old.map((x) => x.seen_median_ms)))} / ${fmt(median(results.typing_busy.old.map((x) => x.seen_p95_ms)))} / ${fmt(Math.max(...results.typing_busy.old.map((x) => x.seen_worst_ms)))} ms (${results.typing_busy.old.map((x) => `${x.seen_n}/${x.seen_total}`).join(", ")}) | ${fmt(median(results.typing_busy.new.map((x) => x.seen_median_ms)))} / ${fmt(median(results.typing_busy.new.map((x) => x.seen_p95_ms)))} / ${fmt(Math.max(...results.typing_busy.new.map((x) => x.seen_worst_ms)))} ms (${results.typing_busy.new.map((x) => `${x.seen_n}/${x.seen_total}`).join(", ")}) |`,
    `| Typing beside 1 busy printer — program received (median of 3) | ${fmt(median(results.typing_busy.old.map((x) => x.heard_median_ms)))} ms | ${fmt(median(results.typing_busy.new.map((x) => x.heard_median_ms)))} ms |`,
    "",
  ]

  await fs.writeFile(path.join(outDir, "speed-summary.json"), JSON.stringify(results, null, 2) + "\n")
  await fs.writeFile(path.join(outDir, "speed-summary.md"), summaryLines.join("\n"))
} finally {
  await shutVibest()
  await slot.remove().catch(async () => {
    await Bun.sleep(20_000)
    await slot.remove().catch(() => {})
  })
}
