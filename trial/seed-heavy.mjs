import childProcess from "node:child_process"
import fs from "node:fs"
import timers from "node:timers/promises"

const OUT = process.env.OUT
const sleep = timers.setTimeout

const sh = (command, args, options = {}) =>
  new Promise((resolve) => {
    const t0 = Date.now()
    childProcess.execFile(
      command,
      args,
      { encoding: "utf8", timeout: 120_000, maxBuffer: 64 << 20, ...options },
      (error, stdout, stderr) =>
        resolve({ ok: error === null, stdout: stdout ?? "", stderr: stderr ?? "", ms: Date.now() - t0 }),
    )
  })

const lead = fs.readFileSync("/tmp/shop-lead", "utf8").trim()
const cwd = `${process.env.HOME}/shop`

const getResult = async (id) => {
  const r = await sh("vibest", ["result", id], { cwd })
  if (!r.ok) return null
  try {
    return JSON.parse(r.stdout)
  } catch {
    return null
  }
}

const init = await getResult(lead)
let prevExec = init?.reply?.executionId ?? 0
const startBatches = Date.now()
const batchDeadline = startBatches + 6 * 60_000
let lastBatch = 0
let batchErrors = 0

console.log(`Seeding up to 530 batches on ${lead} (start exec ${prevExec})`)
for (let n = 1; n <= 530; n++) {
  if (Date.now() > batchDeadline) {
    console.log(`Hit batch deadline at batch ${n - 1}`)
    break
  }
  const sent = await sh("vibest", ["send", lead, "--", `Batch ${n} packed`], { cwd })
  if (!sent.ok) {
    batchErrors++
    if (batchErrors > 5) break
    await sleep(500)
    continue
  }
  const waitEnd = Date.now() + 30_000
  let done = false
  while (Date.now() < waitEnd) {
    const res = await getResult(lead)
    const ex = res?.reply?.executionId ?? 0
    if (ex > prevExec && res?.reply?.outcome === "completed") {
      prevExec = ex
      done = true
      break
    }
    await sleep(80)
  }
  if (!done) {
    batchErrors++
    console.log(`Batch ${n} timed out waiting for completion`)
    if (batchErrors > 3) break
  } else {
    lastBatch = n
  }
}
const batchSeconds = ((Date.now() - startBatches) / 1000).toFixed(1)
console.log(`Seeded ${lastBatch} batches in ${batchSeconds}s (exec ${prevExec}, errors ${batchErrors})`)

// Page through all messages to count and time
let pages = 0
let page1Ms = 0
let totalPageMs = 0
let totalRecords = 0
const roleCounts = {}
let cursor = undefined
for (let p = 1; p <= 50; p++) {
  const args = ["api", "experimental.session.message.list", "--session-id", lead]
  if (cursor) args.push("--cursor", cursor)
  const r = await sh("vibest", args, { cwd })
  if (!r.ok) break
  pages++
  if (p === 1) page1Ms = r.ms
  totalPageMs += r.ms
  const data = JSON.parse(r.stdout)
  for (const m of data.data ?? []) {
    totalRecords++
    roleCounts[m.role] = (roleCounts[m.role] ?? 0) + 1
  }
  cursor = data.cursor?.next
  if (!cursor) break
}

// Also seed stopped sessions up to 100 total (3 at a time, 3-minute budget)
const lsInit = JSON.parse((await sh("vibest", ["ls", "--stopped", "--limit", "100"], { cwd })).stdout)
const existingCount = (lsInit.data ?? []).length
const targetExtra = Math.max(0, 100 - existingCount)
const stopDeadline = Date.now() + 3 * 60_000
let createdStopped = 0
console.log(`Seeding ${targetExtra} stopped manifests (existing ${existingCount})`)
for (let i = 1; i <= targetExtra; i += 3) {
  if (Date.now() > stopDeadline) break
  const batch = [i, i + 1, i + 2].filter((k) => k <= targetExtra)
  await Promise.all(
    batch.map(async (k) => {
      const l = await sh(
        "vibest",
        ["api", "session.launch", "--harness", "pi", "--runtime", "hc", "--title", `Manifest ${k}`, "--prompt", `Manifest ${k}`],
        { cwd },
      )
      if (!l.ok) return
      let sid
      try {
        sid = JSON.parse(l.stdout)?.sessionId ?? JSON.parse(l.stdout)?.data?.sessionId
      } catch {
        return
      }
      if (!sid) return
      const wEnd = Date.now() + 12_000
      while (Date.now() < wEnd) {
        const res = await getResult(sid)
        if (res?.reply?.outcome === "completed") break
        await sleep(200)
      }
      const st = await sh("vibest", ["stop", sid], { cwd })
      if (st.ok) createdStopped++
    }),
  )
}

const ls100 = await sh("vibest", ["ls", "--stopped", "--limit", "100"], { cwd })
const ls50 = await sh("vibest", ["ls", "--stopped"], { cwd })
const resLead = await sh("vibest", ["result", lead], { cwd })
let ls100Data = []
try {
  ls100Data = JSON.parse(ls100.stdout).data ?? []
} catch {}
const stateCounts = {}
for (const s of ls100Data) stateCounts[s.state] = (stateCounts[s.state] ?? 0) + 1

const summary = {
  lead,
  lastBatch,
  batchSeconds: Number(batchSeconds),
  batchErrors,
  execId: prevExec,
  pages,
  page1Ms,
  totalPageMs,
  totalRecords,
  roleCounts,
  ls100Ms: ls100.ms,
  ls100Count: ls100Data.length,
  stateCounts,
  ls50Ms: ls50.ms,
  resultMs: resLead.ms,
  createdStopped,
}
fs.writeFileSync(`${OUT}/heavy-seed.json`, JSON.stringify(summary, null, 2))
console.log("Heavy seed summary:", JSON.stringify(summary))

// Force-stop phone app and run heavy Maestro flow
await sh("adb", ["shell", "am", "force-stop", "dev.vibest.mobile"])
await sleep(2000)
const serial = (await sh("adb", ["get-serialno"])).stdout.trim()
const maestro = await sh(
  "maestro",
  [
    "--device",
    serial,
    "test",
    "--test-output-dir",
    `${OUT}/maestro-heavy`,
    "-e",
    `LAST_BATCH=Batch ${lastBatch} packed`,
    "trial/walk/heavy-long.yaml",
  ],
  { timeout: 600_000, env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: "1", MAESTRO_DRIVER_STARTUP_TIMEOUT: "600000" } },
)
console.log(`heavy-long maestro ok=${maestro.ok} ms=${maestro.ms}`)
if (!maestro.ok) console.log(maestro.stdout.slice(-1500), maestro.stderr.slice(-1500))
