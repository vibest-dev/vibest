import fs from "node:fs/promises"
import path from "node:path"

import { Slot } from "../acceptance/src/slot.ts"

type HeardSample = {
  heard_all_n: number
  total_keys: number
  skip_keys: number
  used_n: number
  used_total: number
  median_ms: number
  p95_ms: number
  worst_ms: number
  window: string
  samples_ms: Array<number>
}

type StartSample = {
  raw: string
  pid: number | null
  window_ms: number
  terminal_ms: number
  letter_ms: number
  complete_ms: number
}

type SeenSample = {
  seen_n: number
  seen_total: number
  seen_median_ms: number
  seen_p95_ms: number
  seen_worst_ms: number
  heard_n: number
  heard_total: number
  heard_median_ms: number
  heard_p95_ms: number
  heard_worst_ms: number
  window: string
  fps: number
  large_fps: number
}

type Pair<T> = {
  round: number
  order: string
  old: T
  new: T
}

const oldApp = process.argv[2]
const newApp = process.argv[3]

if (!oldApp || !newApp) {
  console.error("usage: bun walk/retest-speed.ts <old Vibest.app> <new Vibest.app>")
  process.exit(2)
}

const root = path.resolve(import.meta.dirname, "..")
const walkDir = path.join(root, "walk")
const outDir = path.join(walkDir, "out")
const speedTmp = "/tmp/speed"

await fs.mkdir(outDir, { recursive: true })

await fs.mkdir(speedTmp, { recursive: true })

const X = 20
const Y = 40
const WD = 1400
const HT = 840
const HEARD_ROUNDS = 10
const START_ROUNDS = 10
const SEEN_ROUNDS = 6
const KEYS = 30
const SKIP = 5
const GAP_MS = 1000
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

  const mid = Math.floor(valid.length / 2)

  return valid.length % 2 === 1 ? valid[mid]! : (valid[mid - 1]! + valid[mid]!) / 2
}

const order = (round: number): Array<"old" | "new"> => (round % 2 === 1 ? ["old", "new"] : ["new", "old"])
const slot = new Slot("retest", path.join(await fs.realpath("/tmp"), "dg"))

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
  const sock = "/tmp/retest-warm.sock"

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

const parseTaggedJson = <T>(out: string, prefix: string): T => {
  const line = out.split("\n").find((l) => l.startsWith(prefix))

  if (!line) throw new Error(`missing ${prefix} in output: ${out.slice(0, 400)}`)

  const parsed: T = JSON.parse(line.slice(prefix.length))

  return parsed
}

const fmt = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : "n/a")
const signed = (n: number, d = 1) => (Number.isFinite(n) ? `${n >= 0 ? "+" : ""}${n.toFixed(d)}` : "n/a")

const machine = (await must(["sw_vers", "-productVersion"])).trim() + " " + (await must(["uname", "-m"])).trim()
const heardPairs: Array<Pair<HeardSample>> = []
const startPairs: Array<Pair<StartSample>> = []
const seenPairs: Array<Pair<SeenSample>> = []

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

  await killAllTerminals(env)
  await spawnBenchTerminal(env, projectId, benchDir, ["python3", "-I", path.join(walkDir, "echo.py"), "50000"])
  await Bun.sleep(2500)
  await saveWarmState(envFile, echoState, env.VIBEST_HOME!)

  console.log(
    "=== PART 1: QUIET TYPING, HEARD ONLY, NO SCREEN RECORDING (10 alternating rounds, 30 keys, drop first 5) ===",
  )

  for (let r = 1; r <= HEARD_ROUNDS; r++) {
    const seq = order(r)
    let oldSample: HeardSample | undefined
    let newSample: HeardSample | undefined

    for (const which of seq) {
      await fs.copyFile(echoState, statePath)

      const { pid } = await launchApp(apps[which], envFile)

      await speedCmd("click", X + 520, Y + 420)
      await Bun.sleep(1500)
      await fs.writeFile(path.join(speedTmp, "heard.txt"), "")

      const out = await speedCmd("heard", pid, KEYS, GAP_MS, SKIP)
      const parsed = parseTaggedJson<HeardSample>(out, "HEARD_JSON ")

      console.log(
        `[heard r${r} ${which}] ${parsed.used_n}/${parsed.used_total} (all ${parsed.heard_all_n}/${parsed.total_keys}) med=${parsed.median_ms}ms p95=${parsed.p95_ms}ms worst=${parsed.worst_ms}ms win=${parsed.window}`,
      )

      if (which === "old") oldSample = parsed
      else newSample = parsed

      await shutVibest()
    }

    if (oldSample && newSample) {
      heardPairs.push({ round: r, order: seq.join("->"), old: oldSample, new: newSample })
      console.log(
        `[heard pair ${r}] old=${oldSample.median_ms}ms new=${newSample.median_ms}ms diff=${signed(newSample.median_ms - oldSample.median_ms)}ms`,
      )
    }
  }

  const heardDiffs = heardPairs.map((p) => p.new.median_ms - p.old.median_ms)
  const heardSlower = heardDiffs.filter((d) => d > 0).length
  const heardMedDiff = median(heardDiffs)

  const heardLossDetected = (heardSlower >= 8 && heardMedDiff > 0.5) || (heardSlower >= 7 && heardMedDiff > 2.0)
  console.log(
    `PART 1 PAIRED SUMMARY: new slower in ${heardSlower}/${heardPairs.length} pairs, median diff=${signed(heardMedDiff)}ms, lossDetected=${heardLossDetected}`,
  )

  console.log("=== PART 2: START (10 alternating rounds, window and first terminal) ===")

  for (let r = 1; r <= START_ROUNDS; r++) {
    const seq = order(r)
    let oldSample: StartSample | undefined
    let newSample: StartSample | undefined

    for (const which of seq) {
      await shutVibest()
      await fs.copyFile(echoState, statePath)
      await fs.writeFile(path.join(speedTmp, "heard.txt"), "")

      const out = await speedCmd("start", apps[which], envFile, X, Y, WD, HT)
      const parsed = parseStart(out)

      console.log(`[start r${r} ${which}] ${parsed.raw}`)

      if (which === "old") oldSample = parsed
      else newSample = parsed

      await shutVibest()
    }

    if (oldSample && newSample) {
      startPairs.push({ round: r, order: seq.join("->"), old: oldSample, new: newSample })
      console.log(
        `[start pair ${r}] window diff=${signed(newSample.window_ms - oldSample.window_ms, 0)}ms, terminal diff=${signed(newSample.terminal_ms - oldSample.terminal_ms, 0)}ms`,
      )
    }
  }

  if (!heardLossDetected) {
    console.log("=== PART 3: QUIET TYPING, SEEN WITH RECORDING (6 alternating rounds, 30 keys, drop first 5) ===")

    for (let r = 1; r <= SEEN_ROUNDS; r++) {
      const seq = order(r)
      let oldSample: SeenSample | undefined
      let newSample: SeenSample | undefined

      for (const which of seq) {
        await fs.copyFile(echoState, statePath)

        const { pid } = await launchApp(apps[which], envFile)

        await speedCmd("click", X + 520, Y + 420)
        await Bun.sleep(1500)
        await fs.writeFile(path.join(speedTmp, "heard.txt"), "")

        const out = await speedCmd("seen", pid, KEYS, GAP_MS, SKIP)
        const parsed = parseTaggedJson<SeenSample>(out, "SEEN_JSON ")

        console.log(
          `[seen r${r} ${which}] seen ${parsed.seen_n}/${parsed.seen_total} med=${parsed.seen_median_ms}ms p95=${parsed.seen_p95_ms}ms worst=${parsed.seen_worst_ms}ms | heard ${parsed.heard_n}/${parsed.heard_total} med=${parsed.heard_median_ms}ms | ${parsed.fps}fps win=${parsed.window}`,
        )

        if (which === "old") oldSample = parsed
        else newSample = parsed

        await shutVibest()
      }

      if (oldSample && newSample) {
        seenPairs.push({ round: r, order: seq.join("->"), old: oldSample, new: newSample })
        console.log(
          `[seen pair ${r}] seen diff=${signed(newSample.seen_median_ms - oldSample.seen_median_ms)}ms, heard diff=${signed(newSample.heard_median_ms - oldSample.heard_median_ms)}ms`,
        )
      }
    }
  } else {
    console.log("=== PART 3 SKIPPED: Part 1 heard-only showed a loss ===")
  }

  const startWinDiffs = startPairs.map((p) => p.new.window_ms - p.old.window_ms)
  const startTermDiffs = startPairs.map((p) => p.new.terminal_ms - p.old.terminal_ms)
  const seenDiffs = seenPairs.map((p) => p.new.seen_median_ms - p.old.seen_median_ms)
  const seenHeardDiffs = seenPairs.map((p) => p.new.heard_median_ms - p.old.heard_median_ms)

  const lines: Array<string> = [
    `# Paired Typing & Startup Re-measurement (${machine}, window ${X} ${Y} ${WD} ${HT})`,
    "",
    "## 1. Quiet typing — heard only, no screen recording (10 rounds, 30 keys, drop first 5 => 25 keys)",
    "",
    "| Round | Order | Old med (ms) | New med (ms) | Diff new-old (ms) | Old n/25 | New n/25 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...heardPairs.map(
      (p) =>
        `| ${p.round} | ${p.order} | ${fmt(p.old.median_ms)} | ${fmt(p.new.median_ms)} | ${signed(p.new.median_ms - p.old.median_ms)} | ${p.old.used_n}/${p.old.used_total} | ${p.new.used_n}/${p.new.used_total} |`,
    ),
    "",
    `- Old median of round medians: ${fmt(median(heardPairs.map((p) => p.old.median_ms)))} ms`,
    `- New median of round medians: ${fmt(median(heardPairs.map((p) => p.new.median_ms)))} ms`,
    `- New slower in: ${heardSlower}/${heardPairs.length} pairs, median pair diff: ${signed(heardMedDiff)} ms`,
    "",
    "## 2. Startup — window and first terminal (10 alternating rounds)",
    "",
    "| Round | Order | Old win (ms) | New win (ms) | Win diff | Old term (ms) | New term (ms) | Term diff |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...startPairs.map(
      (p) =>
        `| ${p.round} | ${p.order} | ${fmt(p.old.window_ms, 0)} | ${fmt(p.new.window_ms, 0)} | ${signed(p.new.window_ms - p.old.window_ms, 0)} | ${fmt(p.old.terminal_ms, 0)} | ${fmt(p.new.terminal_ms, 0)} | ${signed(p.new.terminal_ms - p.old.terminal_ms, 0)} |`,
    ),
    "",
    `- Window stands: old median ${fmt(median(startPairs.map((p) => p.old.window_ms)), 0)} ms vs new ${fmt(median(startPairs.map((p) => p.new.window_ms)), 0)} ms; new slower in ${startWinDiffs.filter((d) => d > 0).length}/${startPairs.length} pairs, median pair diff ${signed(median(startWinDiffs), 0)} ms`,
    `- First terminal: old median ${fmt(median(startPairs.map((p) => p.old.terminal_ms)), 0)} ms vs new ${fmt(median(startPairs.map((p) => p.new.terminal_ms)), 0)} ms; new slower in ${startTermDiffs.filter((d) => d > 0).length}/${startPairs.length} pairs, median pair diff ${signed(median(startTermDiffs), 0)} ms`,
    "",
  ]

  if (seenPairs.length > 0) {
    lines.push(
      "## 3. Quiet typing — seen with screen recording (6 alternating rounds, 30 keys, drop first 5 => 25 keys)",
      "",
      "| Round | Order | Old seen (ms) | New seen (ms) | Seen diff | Old heard (ms) | New heard (ms) | Heard diff | Old n/25 | New n/25 |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...seenPairs.map(
        (p) =>
          `| ${p.round} | ${p.order} | ${fmt(p.old.seen_median_ms)} | ${fmt(p.new.seen_median_ms)} | ${signed(p.new.seen_median_ms - p.old.seen_median_ms)} | ${fmt(p.old.heard_median_ms)} | ${fmt(p.new.heard_median_ms)} | ${signed(p.new.heard_median_ms - p.old.heard_median_ms)} | ${p.old.seen_n}/${p.old.seen_total} | ${p.new.seen_n}/${p.new.seen_total} |`,
      ),
      "",
      `- Seen: old median ${fmt(median(seenPairs.map((p) => p.old.seen_median_ms)))} ms vs new ${fmt(median(seenPairs.map((p) => p.new.seen_median_ms)))} ms; new slower in ${seenDiffs.filter((d) => d > 0).length}/${seenPairs.length} pairs, median pair diff ${signed(median(seenDiffs))} ms`,
      `- Heard (under recording): old median ${fmt(median(seenPairs.map((p) => p.old.heard_median_ms)))} ms vs new ${fmt(median(seenPairs.map((p) => p.new.heard_median_ms)))} ms; new slower in ${seenHeardDiffs.filter((d) => d > 0).length}/${seenPairs.length} pairs, median pair diff ${signed(median(seenHeardDiffs))} ms`,
      "",
    )
  } else {
    lines.push("## 3. Quiet typing — seen with screen recording", "", "Skipped because Part 1 showed a loss.", "")
  }

  const report = {
    machine,
    window_target: `${X} ${Y} ${WD} ${HT}`,
    heard_loss_detected: heardLossDetected,
    heard_pairs: heardPairs,
    start_pairs: startPairs,
    seen_pairs: seenPairs,
    summary: {
      heard_slower_pairs: heardSlower,
      heard_total_pairs: heardPairs.length,
      heard_median_pair_diff_ms: heardMedDiff,
      start_window_slower_pairs: startWinDiffs.filter((d) => d > 0).length,
      start_window_median_pair_diff_ms: median(startWinDiffs),
      start_terminal_slower_pairs: startTermDiffs.filter((d) => d > 0).length,
      start_terminal_median_pair_diff_ms: median(startTermDiffs),
      seen_slower_pairs: seenDiffs.filter((d) => d > 0).length,
      seen_total_pairs: seenPairs.length,
      seen_median_pair_diff_ms: median(seenDiffs),
    },
  }

  await fs.writeFile(path.join(outDir, "retest-speed.json"), JSON.stringify(report, null, 2) + "\n")
  await fs.writeFile(path.join(outDir, "retest-speed.md"), lines.join("\n"))
  console.log(lines.join("\n"))
} finally {
  await shutVibest()
  await slot.remove().catch(async () => {
    await Bun.sleep(20_000)
    await slot.remove().catch(() => {})
  })
}
