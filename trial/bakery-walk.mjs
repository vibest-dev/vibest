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

// Push poster.png into Android Downloads and trigger media scan
await sh("adb", ["push", `${OUT}/poster.png`, "/sdcard/Download/poster.png"])
await sh("adb", ["shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", "file:///sdcard/Download/poster.png"])
await sleep(1500)

const summary = { lead }
const r1 = await runMaestro("bakery-phone")
summary.phoneWalkOk = r1.ok
summary.phoneWalkMs = r1.ms

// Force-stop Android and relaunch to test Journey 30 draft survival!
await sh("adb", ["shell", "am", "force-stop", APP])
await sleep(2000)

const r2 = await runMaestro("bakery-relaunch")
summary.relaunchOk = r2.ok
summary.relaunchMs = r2.ms

const res = await sh("vibest", ["result", lead], { cwd })
fs.writeFileSync(`${OUT}/final-result.json`, res.out)
fs.writeFileSync(`${OUT}/bakery-summary.json`, JSON.stringify(summary, null, 2))
say("summary:", JSON.stringify(summary))
