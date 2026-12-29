import childProcess from "node:child_process"
import fs from "node:fs"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const cwd = `${process.env.HOME}/shop`
const APP = "dev.vibest.mobile"
const sleep = timers.setTimeout

const sh = (command, args, options = {}) =>
  new Promise((resolve) => {
    const start = Date.now()
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", timeout: 300_000, maxBuffer: 64 << 20, ...options },
      (error, stdout, stderr) =>
        resolve({ ok: error === null, code: error?.code ?? 0, stdout, stderr, out: `${stdout}${stderr}`.trim(), ms: Date.now() - start }),
    )
  })

const say = (...words) => console.log(new Date().toISOString().slice(11, 19), words.join(" "))
const serial = (await sh("adb", ["get-serialno"])).stdout.trim()
const lead = fs.readFileSync("/tmp/shop-lead", "utf8").trim()

const picture = (name) => sh("sh", ["-c", `adb exec-out screencap -p > '${OUT}/pictures/${name}.png'`])
const runMaestro = async (flow) => {
  say("maestro:", flow)
  const res = await sh(
    "maestro",
    ["--device", serial, "test", "--test-output-dir", `${OUT}/maestro-team`, `trial/walk/${flow}.yaml`],
    { timeout: 600_000, env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: "1", MAESTRO_DRIVER_STARTUP_TIMEOUT: "600000" } },
  )
  say(`maestro ${flow} ok=${res.ok} ms=${res.ms}`)
  if (!res.ok) say(res.out.slice(-1800))
  return res
}

const isConnected = async () => {
  const res = await sh("vibest", ["environment", "ls"], { cwd })
  if (!res.ok) return false
  try {
    return (JSON.parse(res.stdout).phones ?? [])[0]?.connected === true
  } catch {
    return false
  }
}

const until = async (fn, ms, step = 500) => {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await fn()) return Date.now() - start
    await sleep(step)
  }
  return null
}

const summary = { lead }

// 1. Schedule the one-off cross-check automation BEFORE inspecting & restarting
const autoCreate = await sh(
  "vibest",
  ["automation", "create", "Reading cross-check", "--at", "in 3 minutes", "--send-to", lead, "--", "Cross-check stage and poster"],
  { cwd },
)
summary.automationCreateMs = autoCreate.ms
summary.automationCreateOk = autoCreate.ok
fs.writeFileSync(`${OUT}/automation-created.json`, autoCreate.out)
say("automation created:", autoCreate.ok, `${autoCreate.ms}ms`)

// 2. Inspect team, Attention, Projects/Issues, Automation on Android BEFORE restart
const beforeRes = await runMaestro("team-before")
summary.beforeOk = beforeRes.ok

// 3. Restart vibestd in a real PTY while Attention is open and Automation is pending
const restartCmd =
  'stty cols 110; vibest attention ls; time vibest server restart --yes; vibest ls; vibest ls --stopped; vibest attention ls; vibest automation ls'
const restartStart = Date.now()
const restartRes = await sh("script", ["-qec", restartCmd, `${OUT}/restart.txt`], { cwd })
summary.restartScriptMs = Date.now() - restartStart
summary.restartOk = restartRes.ok
say("restart finished:", restartRes.ok, `${summary.restartScriptMs}ms`)

// 4. Measure iroh auto-reconnection without restarting the phone app first
const reconnectMs = await until(isConnected, 90_000, 300)
summary.reconnectAfterRestartMs = reconnectMs
say("phone reconnected after restart:", reconnectMs)
await sleep(2500)
await picture("10-live-after-restart")

// 5. Force-stop & relaunch Android so we also inspect fresh post-restart Home (F74) and answer Attention
await sh("adb", ["shell", "am", "force-stop", APP])
await sleep(2000)
const afterRes = await runMaestro("team-after")
summary.afterOk = afterRes.ok

// 6. Wait for post-restart inter-agent handoff: Stage -> Signage -> Event Lead
const handoffMs = await until(async () => {
  if (!fs.existsSync(`${cwd}/stage.txt`) || !fs.existsSync(`${cwd}/poster.txt`)) return false
  const r = await sh("vibest", ["result", lead], { cwd })
  return r.ok && r.stdout.includes("Both Stage and Signage confirmed")
}, 90_000, 1000)
summary.handoffCompleteMs = handoffMs
say("handoff complete:", handoffMs)

// 7. Wait for the pre-restart automation to fire once after restart
const autoFiredMs = await until(async () => {
  const r = await sh("vibest", ["automation", "ls"], { cwd })
  if (!r.ok) return false
  try {
    const row = (JSON.parse(r.stdout).data ?? []).find((a) => a.name === "Reading cross-check")
    return row && Number(row.runCount ?? 0) >= 1
  } catch {
    return false
  }
}, 210_000, 2000)
summary.automationFiredWaitMs = autoFiredMs
say("automation fired wait:", autoFiredMs)

// Wait for Event Lead's cross-check turn to finish
if (autoFiredMs !== null) {
  await until(async () => {
    const r = await sh("vibest", ["result", lead], { cwd })
    return r.ok && r.stdout.includes("Verified: stage.txt and poster.txt")
  }, 45_000, 1000)
}

// 8. Inspect results on Android: Home, Event Lead chat, Changes, Projects/shop, Issues, Automation
const resultsRes = await runMaestro("team-results")
summary.resultsOk = resultsRes.ok

// Dump final machine-readable states
for (const [file, args] of [
  ["final-ls.json", ["ls"]],
  ["final-ls-stopped.json", ["ls", "--stopped"]],
  ["final-attention.json", ["attention", "ls", "--all"]],
  ["final-automation.json", ["automation", "ls"]],
  ["final-issue-1.json", ["issue", "get", "1"]],
  ["final-issue-2.json", ["issue", "get", "2"]],
]) {
  const r = await sh("vibest", args, { cwd })
  fs.writeFileSync(`${OUT}/${file}`, r.out)
}

fs.writeFileSync(`${OUT}/team-summary.json`, JSON.stringify(summary, null, 2))
say("summary:", JSON.stringify(summary))
