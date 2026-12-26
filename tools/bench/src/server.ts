import fs from "node:fs/promises"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import util from "node:util"

import { PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Schema } from "effect"

import { buildOperations, type ApiClient, type OperationDef, type RequestSpec } from "./operations.ts"
import { seedWorkspace, type BenchFixture } from "./seed.ts"
import { mib, quantile, spread } from "./stats.ts"

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..")
const VIBESTD_ENTRY = path.join(REPO_ROOT, "e2e", "src", "memory", "probed-vibestd.ts")

const decodePing = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ protocol: Schema.Number })))

const decodeProbe = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ at: Schema.Number, error: Schema.optional(Schema.String) })),
)

const decodeCredentialList = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
    }),
  ),
)

interface LatencySummary {
  readonly p50: number
  readonly p95: number
}

interface OperationRun {
  readonly name: string
  readonly alone: LatencySummary
  readonly concurrent: LatencySummary
}

interface RunResult {
  readonly run: number
  readonly startupMs: number
  readonly rssIdleStartBytes: number
  readonly rssPeakBytes: number
  readonly rssQuietAfterBytes: number
  readonly operations: ReadonlyArray<OperationRun>
  readonly messageToEvent: {
    readonly alone: LatencySummary
    readonly concurrent: LatencySummary
  }
}

interface BenchOutput {
  readonly measuredAt: string
  readonly commit: string
  readonly config: {
    readonly runs: number
    readonly calls: number
    readonly warmup: number
    readonly concurrency: number
    readonly quietMs: number
  }
  readonly counts: BenchFixture["counts"]
  readonly runs: ReadonlyArray<RunResult>
  readonly summary: {
    readonly startupMs: ReturnType<typeof spread>
    readonly rssIdleStartMib: ReturnType<typeof spread>
    readonly rssPeakMib: ReturnType<typeof spread>
    readonly rssQuietAfterMib: ReturnType<typeof spread>
    readonly messageToEvent: {
      readonly aloneP50: ReturnType<typeof spread>
      readonly aloneP95: ReturnType<typeof spread>
      readonly concurrentP50: ReturnType<typeof spread>
      readonly concurrentP95: ReturnType<typeof spread>
    }
    readonly operations: ReadonlyArray<{
      readonly name: string
      readonly aloneP50: ReturnType<typeof spread>
      readonly aloneP95: ReturnType<typeof spread>
      readonly concurrentP50: ReturnType<typeof spread>
      readonly concurrentP95: ReturnType<typeof spread>
    }>
  }
}

const rssBytes = (pid: number): number => {
  const proc = Bun.spawnSync({ cmd: ["ps", "-p", String(pid), "-o", "rss="] })

  if (proc.exitCode !== 0) throw new Error(`ps failed for pid ${pid}`)
  const kib = Number(proc.stdout.toString().trim())

  if (!Number.isFinite(kib) || kib <= 0) throw new Error(`unexpected rss for pid ${pid}: ${proc.stdout.toString()}`)

  return kib * 1024
}

const serverEnv = (dirs: {
  readonly vibestHome: string
  readonly homeDir: string
  readonly tmpDir: string
  readonly zdotDir: string
  readonly ceilingDir: string
  readonly probeDir?: string
}) => ({
  HOME: dirs.homeDir,
  VIBEST_HOME: dirs.vibestHome,
  TMPDIR: dirs.tmpDir,
  ZDOTDIR: dirs.zdotDir,
  SHELL: "/bin/sh",
  PATH: "/usr/bin:/bin",
  LANG: "C.UTF-8",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CEILING_DIRECTORIES: dirs.ceilingDir,
  ...(dirs.probeDir !== undefined && { VIBEST_MEMORY_PROBE: dirs.probeDir }),
})

const unixRequest = (
  agent: http.Agent,
  socketPath: string,
  protocol: number | undefined,
  spec: RequestSpec,
): Promise<{ readonly status: number; readonly body: string }> =>
  new Promise((resolve, reject) => {
    const headers: http.OutgoingHttpHeaders = {
      ...(protocol !== undefined && { [PROTOCOL_HEADER]: String(protocol) }),
      ...spec.headers,
    }

    if (spec.body !== undefined) {
      headers["content-type"] = spec.contentType ?? "application/json"
      headers["content-length"] = String(Buffer.byteLength(spec.body))
    }

    const req = http.request(
      {
        agent,
        socketPath,
        method: spec.method,
        path: spec.path,
        headers,
      },
      (res) => {
        const chunks: Array<Buffer> = []
        res.on("data", (chunk: Buffer) => chunks.push(chunk))
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") })
        })
      },
    )

    req.on("error", reject)

    if (spec.body !== undefined) req.write(spec.body)
    req.end()
  })

const startServer = async (dirs: {
  readonly vibestHome: string
  readonly homeDir: string
  readonly tmpDir: string
  readonly zdotDir: string
  readonly ceilingDir: string
  readonly probeDir?: string
}) => {
  await Promise.all([
    fs.mkdir(dirs.tmpDir, { recursive: true, mode: 0o700 }),
    fs.mkdir(dirs.zdotDir, { recursive: true, mode: 0o700 }),
    ...(dirs.probeDir !== undefined ? [fs.mkdir(dirs.probeDir, { recursive: true, mode: 0o700 })] : []),
  ])

  const socketPath = path.join(dirs.vibestHome, "vibest.sock")

  if (Buffer.byteLength(socketPath) >= 100) {
    throw new Error(`unix socket path too long (${Buffer.byteLength(socketPath)} bytes): ${socketPath}`)
  }

  const startedAt = performance.now()

  const proc = Bun.spawn([process.execPath, VIBESTD_ENTRY], {
    cwd: REPO_ROOT,
    env: serverEnv(dirs),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })

  const stderrChunks: Array<string> = []
  void new Response(proc.stderr).text().then((text) => stderrChunks.push(text))

  const probeAgent = new http.Agent({ keepAlive: false })
  let protocol = 0
  let startupMs = 0

  try {
    const deadline = Date.now() + 30_000

    while (Date.now() < deadline) {
      if (proc.exitCode !== null) {
        await Bun.sleep(50)
        throw new Error(`vibestd exited early with ${proc.exitCode}: ${stderrChunks.join("")}`)
      }

      try {
        const res = await unixRequest(probeAgent, socketPath, undefined, { method: "GET", path: "/api/server/ping" })

        if (res.status === 200) {
          startupMs = performance.now() - startedAt
          protocol = decodePing(res.body).protocol
          break
        }
      } catch {}

      await Bun.sleep(5)
    }
  } finally {
    probeAgent.destroy()
  }

  if (protocol === 0) {
    proc.kill("SIGKILL")
    await proc.exited
    throw new Error(`vibestd did not answer ping within 30s: ${stderrChunks.join("")}`)
  }

  const stop = async () => {
    if (proc.exitCode !== null) return
    proc.kill("SIGTERM")
    const exited = await Promise.race([proc.exited.then(() => true), Bun.sleep(10_000).then(() => false)])

    if (!exited) {
      proc.kill("SIGKILL")
      await proc.exited
    }
  }

  return { proc, pid: proc.pid, socketPath, protocol, startupMs, stop }
}

const probeMemory = async (pid: number, probeDir: string, label: string, snapshotPath?: string) => {
  const out = path.join(probeDir, `${pid}.json`)
  const asked = Date.now()
  await fs.writeFile(
    path.join(probeDir, `${pid}.request`),
    JSON.stringify({ label, ...(snapshotPath !== undefined && { snapshot: snapshotPath }) }),
  )
  process.kill(pid, "SIGUSR2")
  const deadline = Date.now() + 120_000

  while (Date.now() < deadline) {
    const raw = await fs.readFile(out, "utf8").catch(() => undefined)

    if (raw !== undefined) {
      const parsed = decodeProbe(raw)

      if (parsed.at >= asked) {
        if (parsed.error !== undefined) throw new Error(`memory probe failed: ${parsed.error}`)

        return raw
      }
    }

    await Bun.sleep(50)
  }

  throw new Error(`memory probe timed out for ${label}`)
}

const seedSecretsThroughServer = async (
  templateDirs: {
    readonly vibestHome: string
    readonly homeDir: string
    readonly tmpDir: string
    readonly zdotDir: string
    readonly ceilingDir: string
  },
  fixture: BenchFixture,
) => {
  const srv = await startServer(templateDirs)
  const agent = new http.Agent({ keepAlive: true, maxSockets: 4 })

  try {
    for (let i = 1; i <= 5; i++) {
      const res = await unixRequest(agent, srv.socketPath, srv.protocol, {
        method: "PUT",
        path: `/api/secret/bench-secret-${i}`,
        body: JSON.stringify({
          value: `bench-secret-value-${String(i).padStart(4, "0")}`,
          description: `Benchmark secret ${i}`,
        }),
      })

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`seed secret ${i} failed with ${res.status}: ${res.body}`)
      }
    }

    for (const [integration, key, label] of [
      ["openai", "sk-bench-primary-0001", "Bench OpenAI Primary"],
      ["anthropic", "sk-ant-bench-primary-0001", "Bench Anthropic Primary"],
    ] as const) {
      const res = await unixRequest(agent, srv.socketPath, srv.protocol, {
        method: "POST",
        path: `/api/integration/${integration}/connect/key`,
        body: JSON.stringify({ key, label }),
      })

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`seed credential ${integration} failed with ${res.status}: ${res.body}`)
      }
    }

    const listed = await unixRequest(agent, srv.socketPath, srv.protocol, { method: "GET", path: "/api/credential" })

    if (listed.status !== 200) throw new Error(`seed credential list failed with ${listed.status}`)
    const parsed = decodeCredentialList(listed.body)
    const primary = parsed.data.find((entry) => entry.label === "Bench OpenAI Primary")

    if (!primary) throw new Error("seeded primary credential not found")
    fixture.credentialActivateId = primary.id
  } finally {
    agent.destroy()
    await srv.stop()
  }

  await fs.rm(path.join(templateDirs.vibestHome, "vibestd.log"), { force: true })
  await fs.rm(path.join(templateDirs.vibestHome, "vibestd.json"), { force: true })
  await fs.rm(path.join(templateDirs.vibestHome, "vibest.sock"), { force: true })
}

const openEventStream = (socketPath: string, protocol: number) =>
  new Promise<{
    readonly waitForMarker: (marker: string) => Promise<number>
    readonly close: () => void
  }>((resolve, reject) => {
    const waiters = new Map<string, (at: number) => void>()
    const seen = new Map<string, number>()
    let buffer = ""
    let connected = false

    const handleFrame = (rawFrame: string) => {
      const at = performance.now()

      const dataLines = rawFrame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())

      if (dataLines.length === 0) return
      const payload = dataLines.join("\n")

      if (!connected && payload.includes('"server.connected"')) {
        connected = true
        resolve({
          waitForMarker: (marker) => {
            const already = seen.get(marker)

            if (already !== undefined) {
              seen.delete(marker)

              return Promise.resolve(already)
            }

            return new Promise<number>((done) => waiters.set(marker, done))
          },
          close: () => req.destroy(),
        })

        return
      }

      if (!payload.includes('"session.inbox.enqueued"')) return

      const match = /bench-evt-[0-9a-z-]+/.exec(payload)

      if (!match) return
      const marker = match[0]
      const waiter = waiters.get(marker)

      if (waiter !== undefined) {
        waiters.delete(marker)
        waiter(at)
      } else {
        seen.set(marker, at)
      }
    }

    const req = http.request(
      {
        socketPath,
        method: "GET",
        path: "/api/event",
        headers: {
          [PROTOCOL_HEADER]: String(protocol),
          accept: "text/event-stream",
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`event.subscribe returned ${res.statusCode}`))

          return
        }

        res.setEncoding("utf8")
        res.on("data", (chunk: string) => {
          buffer += chunk

          for (let idx = buffer.indexOf("\n\n"); idx !== -1; idx = buffer.indexOf("\n\n")) {
            const frame = buffer.slice(0, idx)
            buffer = buffer.slice(idx + 2)
            handleFrame(frame)
          }
        })
      },
    )

    req.on("error", (err) => {
      if (!connected) reject(err)
    })

    req.end()
  })

const measureMessageToEvent = async (
  socketPath: string,
  protocol: number,
  client: ApiClient,
  sessionId: string,
  warmup: number,
  calls: number,
  concurrency: number,
) => {
  const stream = await openEventStream(socketPath, protocol)
  let seq = 0

  const sendOne = async () => {
    const marker = `bench-evt-${seq++}`
    const waiter = stream.waitForMarker(marker)
    const started = performance.now()

    const res = await client.call({
      method: "POST",
      path: `/api/session/${sessionId}/send`,
      body: JSON.stringify({ text: `event latency check ${marker}` }),
    })

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`messageToEvent send failed with ${res.status}: ${res.body}`)
    }

    const arrivedAt = await waiter

    return arrivedAt - started
  }

  try {
    for (let i = 0; i < warmup; i++) await sendOne()

    const alone: Array<number> = []

    for (let i = 0; i < calls; i++) alone.push(await sendOne())

    const concurrent: Array<number> = []
    let remaining = calls

    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (true) {
          if (remaining <= 0) return
          remaining--
          concurrent.push(await sendOne())
        }
      }),
    )

    return {
      alone: { p50: quantile(alone, 50), p95: quantile(alone, 95) },
      concurrent: { p50: quantile(concurrent, 50), p95: quantile(concurrent, 95) },
    }
  } finally {
    stream.close()
  }
}

const measureOperation = async (
  op: OperationDef,
  client: ApiClient,
  warmup: number,
  calls: number,
  concurrency: number,
): Promise<OperationRun> => {
  let seq = 0

  const invoke = async (slot: number) => {
    const spec = op.build(seq++, slot)
    const started = performance.now()
    const res = await client.call(spec)
    const elapsed = performance.now() - started

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`operation ${op.name} failed with HTTP ${res.status}: ${res.body.slice(0, 300)}`)
    }

    op.afterCall?.(res.status, res.body)

    return elapsed
  }

  if (op.beforePhase) await op.beforePhase()

  for (let i = 0; i < warmup; i++) await invoke(0)

  const alone: Array<number> = []

  for (let i = 0; i < calls; i++) alone.push(await invoke(0))

  const concurrent: Array<number> = []
  let remaining = calls

  await Promise.all(
    Array.from({ length: concurrency }, async (_unused, slot) => {
      while (true) {
        if (remaining <= 0) return
        remaining--
        concurrent.push(await invoke(slot))
      }
    }),
  )

  if (op.afterOperation) await op.afterOperation()

  return {
    name: op.name,
    alone: { p50: quantile(alone, 50), p95: quantile(alone, 95) },
    concurrent: { p50: quantile(concurrent, 50), p95: quantile(concurrent, 95) },
  }
}

const copyDirectory = async (src: string, dest: string) => {
  await fs.rm(dest, { recursive: true, force: true })
  await fs.cp(src, dest, { recursive: true })
}

const gitCommit = () =>
  Bun.spawnSync({ cmd: ["git", "rev-parse", "--short", "HEAD"], cwd: REPO_ROOT })
    .stdout.toString()
    .trim()

const formatSpread = (s: ReturnType<typeof spread>, unit: string) =>
  `${s.median.toFixed(1)}${unit} (${s.min.toFixed(1)}–${s.max.toFixed(1)})`

const main = async () => {
  const { values } = util.parseArgs({
    args: process.argv.slice(2),
    options: {
      "work-dir": { type: "string" },
      runs: { type: "string", default: "3" },
      calls: { type: "string", default: "200" },
      warmup: { type: "string", default: "20" },
      concurrency: { type: "string", default: "8" },
      "quiet-ms": { type: "string", default: "300000" },
      filter: { type: "string" },
      out: { type: "string" },
      diagnose: { type: "boolean", default: false },
    },
  })

  const runs = Number(values.runs)
  const calls = Number(values.calls)
  const warmup = Number(values.warmup)
  const concurrency = Number(values.concurrency)
  const quietMs = Number(values["quiet-ms"])
  const filter = values.filter ? new RegExp(values.filter) : undefined
  const diagnose = values.diagnose
  const workDir = values["work-dir"] ?? path.join(os.homedir(), "Library", "Caches", "vibest-team", "bench")

  await fs.mkdir(workDir, { recursive: true, mode: 0o700 })

  const templateDir = path.join(workDir, "tpl")
  const projectsRoot = path.join(workDir, "p")
  await fs.rm(templateDir, { recursive: true, force: true })
  await fs.rm(projectsRoot, { recursive: true, force: true })

  const templateDirs = {
    vibestHome: path.join(templateDir, "v"),
    homeDir: path.join(templateDir, "h"),
    tmpDir: path.join(templateDir, "t"),
    zdotDir: path.join(templateDir, "z"),
    ceilingDir: workDir,
  }

  console.log(`seeding template workspace in ${workDir} ...`)
  const seedStart = performance.now()

  const fixture = await seedWorkspace({
    vibestHome: templateDirs.vibestHome,
    homeDir: templateDirs.homeDir,
    projectsRoot,
  })

  await seedSecretsThroughServer(templateDirs, fixture)

  console.log(
    `seeded in ${((performance.now() - seedStart) / 1000).toFixed(1)}s: ` +
      `projects=${fixture.counts.projects} sessions=${fixture.counts.sessions} ` +
      `(active=${fixture.counts.activeSessions}) messages=${fixture.counts.messages} ` +
      `issues=${fixture.counts.issues} automations=${fixture.counts.automations} ` +
      `attention=${fixture.counts.attention} events=${fixture.counts.events}`,
  )

  const results: Array<RunResult> = []

  for (let r = 1; r <= runs; r++) {
    const runDir = path.join(workDir, `r${r}`)
    await fs.rm(runDir, { recursive: true, force: true })
    await fs.mkdir(runDir, { recursive: true, mode: 0o700 })

    const dirs = {
      vibestHome: path.join(runDir, "v"),
      homeDir: path.join(runDir, "h"),
      tmpDir: path.join(runDir, "t"),
      zdotDir: path.join(runDir, "z"),
      ceilingDir: workDir,
      ...(diagnose && { probeDir: path.join(runDir, "pr") }),
    }

    await copyDirectory(templateDirs.vibestHome, dirs.vibestHome)
    await copyDirectory(templateDirs.homeDir, dirs.homeDir)

    console.log(`\n=== Run ${r}/${runs} ===`)
    const srv = await startServer(dirs)
    console.log(`started vibestd pid=${srv.pid} in ${srv.startupMs.toFixed(1)} ms`)

    const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency * 2 })

    const client: ApiClient = {
      call: (spec) => unixRequest(agent, srv.socketPath, srv.protocol, spec),
    }

    try {
      if (quietMs > 0) {
        console.log(`waiting ${(quietMs / 1000).toFixed(0)}s idle after start ...`)
        await Bun.sleep(quietMs)
      }

      const rssIdleStartBytes = rssBytes(srv.pid)
      console.log(`RSS (a) idle after start: ${mib(rssIdleStartBytes)} MiB`)

      if (diagnose && dirs.probeDir) {
        const snap = path.join(runDir, "idle-start.heapsnapshot")
        const info = await probeMemory(srv.pid, dirs.probeDir, "idle-start", snap)
        console.log(`probe idle-start: ${info}`)
      }

      let rssPeakBytes = rssIdleStartBytes
      let polling = true

      const peakSampler = (async () => {
        while (polling) {
          try {
            const current = rssBytes(srv.pid)

            if (current > rssPeakBytes) rssPeakBytes = current
          } catch {
            return
          }

          await Bun.sleep(100)
        }
      })()

      const allOps = buildOperations(fixture, client)
      const selectedOps = filter ? allOps.filter((op) => filter.test(op.name)) : allOps
      const opRuns: Array<OperationRun> = []

      for (const op of selectedOps) {
        const opResult = await measureOperation(op, client, warmup, calls, concurrency)
        opRuns.push(opResult)
        console.log(
          `  ${op.name.padEnd(36)} alone p50=${opResult.alone.p50.toFixed(2)}ms p95=${opResult.alone.p95.toFixed(2)}ms | ` +
            `c${concurrency} p50=${opResult.concurrent.p50.toFixed(2)}ms p95=${opResult.concurrent.p95.toFixed(2)}ms`,
        )
      }

      const messageToEvent = await measureMessageToEvent(
        srv.socketPath,
        srv.protocol,
        client,
        fixture.sessions.sendTarget,
        warmup,
        calls,
        concurrency,
      )

      console.log(
        `  ${"message.to_event".padEnd(36)} alone p50=${messageToEvent.alone.p50.toFixed(2)}ms p95=${messageToEvent.alone.p95.toFixed(2)}ms | ` +
          `c${concurrency} p50=${messageToEvent.concurrent.p50.toFixed(2)}ms p95=${messageToEvent.concurrent.p95.toFixed(2)}ms`,
      )

      polling = false
      await peakSampler
      agent.destroy()

      console.log(`RSS (c) peak during run: ${mib(rssPeakBytes)} MiB`)

      if (quietMs > 0) {
        console.log(`waiting ${(quietMs / 1000).toFixed(0)}s quiet after run ...`)
        await Bun.sleep(quietMs)
      }

      const rssQuietAfterBytes = rssBytes(srv.pid)
      console.log(`RSS (b) quiet after run: ${mib(rssQuietAfterBytes)} MiB`)

      if (diagnose && dirs.probeDir) {
        const snap = path.join(runDir, "quiet-after.heapsnapshot")
        const info = await probeMemory(srv.pid, dirs.probeDir, "quiet-after", snap)
        console.log(`probe quiet-after: ${info}`)
      }

      results.push({
        run: r,
        startupMs: srv.startupMs,
        rssIdleStartBytes,
        rssPeakBytes,
        rssQuietAfterBytes,
        operations: opRuns,
        messageToEvent,
      })
    } finally {
      agent.destroy()
      await srv.stop()

      if (!diagnose) await fs.rm(runDir, { recursive: true, force: true })
    }
  }

  const opNames = results[0]?.operations.map((o) => o.name) ?? []

  const output: BenchOutput = {
    measuredAt: new Date().toISOString(),
    commit: gitCommit(),
    config: { runs, calls, warmup, concurrency, quietMs },
    counts: fixture.counts,
    runs: results,
    summary: {
      startupMs: spread(results.map((r) => r.startupMs)),
      rssIdleStartMib: spread(results.map((r) => mib(r.rssIdleStartBytes))),
      rssPeakMib: spread(results.map((r) => mib(r.rssPeakBytes))),
      rssQuietAfterMib: spread(results.map((r) => mib(r.rssQuietAfterBytes))),
      messageToEvent: {
        aloneP50: spread(results.map((r) => r.messageToEvent.alone.p50)),
        aloneP95: spread(results.map((r) => r.messageToEvent.alone.p95)),
        concurrentP50: spread(results.map((r) => r.messageToEvent.concurrent.p50)),
        concurrentP95: spread(results.map((r) => r.messageToEvent.concurrent.p95)),
      },
      operations: opNames.map((name, idx) => ({
        name,
        aloneP50: spread(results.map((r) => r.operations[idx]!.alone.p50)),
        aloneP95: spread(results.map((r) => r.operations[idx]!.alone.p95)),
        concurrentP50: spread(results.map((r) => r.operations[idx]!.concurrent.p50)),
        concurrentP95: spread(results.map((r) => r.operations[idx]!.concurrent.p95)),
      })),
    },
  }

  console.log("\n=== Memory Summary (median and spread) ===")
  console.log(`(a) Idle after start: ${formatSpread(output.summary.rssIdleStartMib, " MiB")}`)
  console.log(`(b) Quiet after run:  ${formatSpread(output.summary.rssQuietAfterMib, " MiB")}`)
  console.log(`(c) Peak during run:  ${formatSpread(output.summary.rssPeakMib, " MiB")}`)
  console.log(`Server startup:       ${formatSpread(output.summary.startupMs, " ms")}`)
  console.log("\n=== Operations Summary (ms, median and spread across runs) ===")

  for (const op of output.summary.operations) {
    console.log(
      `  ${op.name.padEnd(36)} alone p50=${formatSpread(op.aloneP50, "")} p95=${formatSpread(op.aloneP95, "")} | ` +
        `c${concurrency} p50=${formatSpread(op.concurrentP50, "")} p95=${formatSpread(op.concurrentP95, "")}`,
    )
  }

  console.log(
    `  ${"message.to_event".padEnd(36)} alone p50=${formatSpread(output.summary.messageToEvent.aloneP50, "")} p95=${formatSpread(output.summary.messageToEvent.aloneP95, "")} | ` +
      `c${concurrency} p50=${formatSpread(output.summary.messageToEvent.concurrentP50, "")} p95=${formatSpread(output.summary.messageToEvent.concurrentP95, "")}`,
  )

  if (values.out) {
    await fs.mkdir(path.dirname(path.resolve(values.out)), { recursive: true })
    await fs.writeFile(values.out, `${JSON.stringify(output, null, 2)}\n`)
    console.log(`\nwrote ${values.out}`)
  }

  if (!diagnose) {
    await fs.rm(templateDir, { recursive: true, force: true })
    await fs.rm(projectsRoot, { recursive: true, force: true })
  }
}

await main()
