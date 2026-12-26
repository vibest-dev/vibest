import fs from "node:fs/promises"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import util from "node:util"

import { buildOperations, type ApiClient, type OperationDef, type RequestSpec } from "./operations.ts"
import type { BenchFixture } from "./seed.ts"
import { mib, quantile, spread } from "./stats.ts"

const PROTOCOL_HEADER = "vibest-protocol"
const SESSION_HEADER = "vibest-session-id"

interface LatencySummary {
  readonly p50: number
  readonly p95: number
}

interface OperationRun {
  readonly name: string
  readonly alone: LatencySummary
  readonly concurrent: LatencySummary
}

interface WorkflowPhaseSummary {
  readonly started: LatencySummary
  readonly finished: LatencySummary
  readonly waiting: LatencySummary
  readonly perSecond: number
}

interface WorkflowLifecycleResult {
  readonly alone: WorkflowPhaseSummary
  readonly concurrent: WorkflowPhaseSummary
}

interface PackedStartResult {
  readonly startupMs: number
  readonly yamlAgentMs: number
  readonly firstScriptMs: number
  readonly firstMcpMs: number
  readonly totalMs: number
  readonly rssBytes: number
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
  readonly workflowLifecycle: WorkflowLifecycleResult
  readonly packedStart: PackedStartResult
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
    readonly workflowCalls: number
  }
  readonly counts: BenchFixture["counts"]
  readonly runs: ReadonlyArray<RunResult>
  readonly summary: {
    readonly startupMs: ReturnType<typeof spread>
    readonly rssIdleStartMib: ReturnType<typeof spread>
    readonly rssPeakMib: ReturnType<typeof spread>
    readonly rssQuietAfterMib: ReturnType<typeof spread>
    readonly packedStart: {
      readonly startupMs: ReturnType<typeof spread>
      readonly yamlAgentMs: ReturnType<typeof spread>
      readonly firstScriptMs: ReturnType<typeof spread>
      readonly firstMcpMs: ReturnType<typeof spread>
      readonly totalMs: ReturnType<typeof spread>
      readonly rssMib: ReturnType<typeof spread>
    }
    readonly workflowLifecycle: {
      readonly aloneStartedP50: ReturnType<typeof spread>
      readonly aloneFinishedP50: ReturnType<typeof spread>
      readonly aloneWaitingP50: ReturnType<typeof spread>
      readonly alonePerSecond: ReturnType<typeof spread>
      readonly concurrentStartedP50: ReturnType<typeof spread>
      readonly concurrentFinishedP50: ReturnType<typeof spread>
      readonly concurrentWaitingP50: ReturnType<typeof spread>
      readonly concurrentPerSecond: ReturnType<typeof spread>
    }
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

  if (proc.exitCode !== 0) throw new Error(`memory sample failed: ps exited ${proc.exitCode} for pid ${pid}`)
  const kib = Number(proc.stdout.toString().trim())

  if (!Number.isFinite(kib) || kib <= 0)
    throw new Error(`memory sample failed: unexpected rss for pid ${pid}: ${proc.stdout.toString()}`)

  return kib * 1024
}

const serverEnv = (dirs: {
  readonly vibestHome: string
  readonly homeDir: string
  readonly tmpDir: string
  readonly zdotDir: string
  readonly ceilingDir: string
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

const startServer = async (
  repoRoot: string,
  dirs: {
    readonly vibestHome: string
    readonly homeDir: string
    readonly tmpDir: string
    readonly zdotDir: string
    readonly ceilingDir: string
  },
) => {
  await Promise.all([
    fs.mkdir(dirs.tmpDir, { recursive: true, mode: 0o700 }),
    fs.mkdir(dirs.zdotDir, { recursive: true, mode: 0o700 }),
  ])

  const entry = path.join(repoRoot, "e2e", "src", "memory", "probed-vibestd.ts")
  const socketPath = path.join(dirs.vibestHome, "vibest.sock")

  if (Buffer.byteLength(socketPath) >= 100) {
    throw new Error(`unix socket path too long (${Buffer.byteLength(socketPath)} bytes): ${socketPath}`)
  }

  const startedAt = performance.now()

  const proc = Bun.spawn([process.execPath, entry], {
    cwd: repoRoot,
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
          const parsed = JSON.parse(res.body) as { readonly protocol?: number }

          if (typeof parsed.protocol !== "number" || parsed.protocol <= 0) {
            throw new Error(`invalid ping response: ${res.body}`)
          }

          protocol = parsed.protocol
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

const seedSecretsThroughServer = async (
  repoRoot: string,
  templateDirs: {
    readonly vibestHome: string
    readonly homeDir: string
    readonly tmpDir: string
    readonly zdotDir: string
    readonly ceilingDir: string
  },
  fixture: BenchFixture,
) => {
  const srv = await startServer(repoRoot, templateDirs)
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
    const parsed = JSON.parse(listed.body) as {
      readonly data: ReadonlyArray<{ readonly id: string; readonly label: string }>
    }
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

const openEventStream = (socketPath: string, protocol: number, matcher: RegExp, streamPath = "/api/event") =>
  new Promise<{
    readonly waitForMarker: (marker: string) => Promise<number>
    readonly seenCount: (marker: string) => number
    readonly close: () => void
  }>((resolve, reject) => {
    const waiters = new Map<string, (at: number) => void>()
    const seen = new Map<string, number>()
    const counts = new Map<string, number>()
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
          seenCount: (marker) => counts.get(marker) ?? 0,
          close: () => req.destroy(),
        })

        return
      }

      if (!payload.includes('"session.inbox.enqueued"')) return

      const match = matcher.exec(payload)

      if (!match) return
      const marker = match[1] ?? match[0]
      counts.set(marker, (counts.get(marker) ?? 0) + 1)
      const waiter = waiters.get(marker)

      if (waiter !== undefined) {
        waiters.delete(marker)
        waiter(at)
      } else if (!seen.has(marker)) {
        seen.set(marker, at)
      }
    }

    const req = http.request(
      {
        socketPath,
        method: "GET",
        path: streamPath,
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
  const stream = await openEventStream(socketPath, protocol, /bench-evt-[0-9a-z-]+/)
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

const measureWorkflowLifecycle = async (
  socketPath: string,
  protocol: number,
  client: ApiClient,
  creatorSessionId: string,
  warmup: number,
  calls: number,
  concurrency: number,
): Promise<WorkflowLifecycleResult> => {
  const stream = await openEventStream(
    socketPath,
    protocol,
    /(wfr_[0-9A-Za-z]+):end/,
    `/api/event?types=session.inbox.enqueued&sessionId=${encodeURIComponent(creatorSessionId)}`,
  )

  const runOne = async () => {
    const t0 = performance.now()

    const res = await client.call({
      method: "POST",
      path: "/api/experimental/workflow",
      headers: { [SESSION_HEADER]: `${creatorSessionId};process=1` },
      body: JSON.stringify({ codeFile: "bench-workflow.js" }),
    })

    const tStarted = performance.now()

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`workflow lifecycle run failed with ${res.status}: ${res.body}`)
    }

    const parsed = JSON.parse(res.body) as { readonly workflowRunId?: string; readonly status?: string }

    if (typeof parsed.workflowRunId !== "string" || parsed.status !== "running") {
      throw new Error(`workflow lifecycle unexpected start answer: ${res.body}`)
    }

    const tFinished = await stream.waitForMarker(parsed.workflowRunId)

    return {
      id: parsed.workflowRunId,
      started: tStarted - t0,
      finished: tFinished - t0,
      waiting: Math.max(0, tFinished - tStarted),
    }
  }

  try {
    for (let i = 0; i < warmup; i++) await runOne()

    const aloneStarted: Array<number> = []
    const aloneFinished: Array<number> = []
    const aloneWaiting: Array<number> = []
    const aloneIds: Array<string> = []
    const aloneStart = performance.now()

    for (let i = 0; i < calls; i++) {
      const sample = await runOne()
      aloneStarted.push(sample.started)
      aloneFinished.push(sample.finished)
      aloneWaiting.push(sample.waiting)
      aloneIds.push(sample.id)
    }

    const aloneWallMs = performance.now() - aloneStart

    const concStarted: Array<number> = []
    const concFinished: Array<number> = []
    const concWaiting: Array<number> = []
    const concIds: Array<string> = []
    let remaining = calls
    const concStart = performance.now()

    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (true) {
          if (remaining <= 0) return
          remaining--
          const sample = await runOne()
          concStarted.push(sample.started)
          concFinished.push(sample.finished)
          concWaiting.push(sample.waiting)
          concIds.push(sample.id)
        }
      }),
    )

    const concWallMs = performance.now() - concStart
    await Bun.sleep(50)

    for (const id of [...aloneIds, ...concIds]) {
      const count = stream.seenCount(id)

      if (count !== 1) throw new Error(`workflow ${id} emitted ${count} closing notices, expected 1`)
    }

    const lastId = concIds.at(-1) ?? aloneIds.at(-1)

    if (lastId !== undefined) {
      const check = await client.call({ method: "GET", path: `/api/experimental/workflow/${lastId}` })

      if (check.status !== 200) throw new Error(`workflow verify get failed: ${check.status}`)
      const run = JSON.parse(check.body) as { readonly status?: string; readonly output?: { readonly ok?: boolean } }

      if (run.status !== "completed" || run.output?.ok !== true) {
        throw new Error(`workflow ${lastId} did not complete with expected output: ${check.body}`)
      }
    }

    return {
      alone: {
        started: { p50: quantile(aloneStarted, 50), p95: quantile(aloneStarted, 95) },
        finished: { p50: quantile(aloneFinished, 50), p95: quantile(aloneFinished, 95) },
        waiting: { p50: quantile(aloneWaiting, 50), p95: quantile(aloneWaiting, 95) },
        perSecond: (calls * 1000) / aloneWallMs,
      },
      concurrent: {
        started: { p50: quantile(concStarted, 50), p95: quantile(concStarted, 95) },
        finished: { p50: quantile(concFinished, 50), p95: quantile(concFinished, 95) },
        waiting: { p50: quantile(concWaiting, 50), p95: quantile(concWaiting, 95) },
        perSecond: (calls * 1000) / concWallMs,
      },
    }
  } finally {
    stream.close()
  }
}

const measurePackedStart = async (
  repoRoot: string,
  workParent: string,
  templateVibestHome: string,
  templateHomeDir: string,
  ceilingDir: string,
): Promise<PackedStartResult> => {
  const packedDir = await fs.mkdtemp(path.join(workParent, "p"))
  const mcpDummyPath = path.join(import.meta.dirname, "mcp-dummy.ts")

  const dirs = {
    vibestHome: path.join(packedDir, "v"),
    homeDir: path.join(packedDir, "h"),
    tmpDir: path.join(packedDir, "t"),
    zdotDir: path.join(packedDir, "z"),
    ceilingDir,
  }

  try {
    await copyDirectory(templateVibestHome, dirs.vibestHome)
    await copyDirectory(templateHomeDir, dirs.homeDir)

    const agentsDir = path.join(dirs.vibestHome, "agents")
    await fs.mkdir(agentsDir, { recursive: true })
    await fs.writeFile(
      path.join(agentsDir, "bench-agent.md"),
      [
        "---",
        "name: bench-agent",
        "description: Benchmark custom YAML agent",
        "mcpServers:",
        "  - bench-live",
        "---",
        "You are a benchmark YAML agent.",
        "",
      ].join("\n"),
    )

    const totalStart = performance.now()
    const srv = await startServer(repoRoot, dirs)
    const agent = new http.Agent({ keepAlive: true, maxSockets: 4 })

    try {
      const yamlStart = performance.now()
      const agentRes = await unixRequest(agent, srv.socketPath, srv.protocol, { method: "GET", path: "/api/agent" })
      const yamlAgentMs = performance.now() - yamlStart

      if (agentRes.status !== 200) throw new Error(`packed agent.list failed: ${agentRes.status}`)
      const agents = (JSON.parse(agentRes.body) as { readonly data: ReadonlyArray<{ readonly agentId: string }> }).data

      if (!agents.some((a) => a.agentId === "bench-agent")) {
        throw new Error(`packed start did not load YAML agent bench-agent: ${agentRes.body.slice(0, 300)}`)
      }

      const scriptStart = performance.now()
      const scriptRes = await unixRequest(agent, srv.socketPath, srv.protocol, {
        method: "POST",
        path: "/api/experimental/codemode/execute",
        body: JSON.stringify({ code: "return 2 + 2" }),
      })
      const firstScriptMs = performance.now() - scriptStart

      if (scriptRes.status !== 200 || (JSON.parse(scriptRes.body) as { readonly value?: unknown }).value !== 4) {
        throw new Error(`packed codemode.execute failed (${scriptRes.status}): ${scriptRes.body}`)
      }

      const mcpStart = performance.now()
      const addRes = await unixRequest(agent, srv.socketPath, srv.protocol, {
        method: "PUT",
        path: "/api/mcp/server/bench-live",
        body: JSON.stringify({ type: "local", command: [process.execPath, mcpDummyPath] }),
      })

      if (addRes.status < 200 || addRes.status >= 300) {
        throw new Error(`packed mcp.add failed (${addRes.status}): ${addRes.body}`)
      }

      const connectRes = await unixRequest(agent, srv.socketPath, srv.protocol, {
        method: "POST",
        path: "/api/mcp/server/bench-live/connect",
      })

      if (connectRes.status !== 200) {
        throw new Error(`packed mcp.connect failed (${connectRes.status}): ${connectRes.body}`)
      }

      const toolsRes = await unixRequest(agent, srv.socketPath, srv.protocol, {
        method: "GET",
        path: "/api/mcp/tool?server=bench-live",
      })
      const firstMcpMs = performance.now() - mcpStart

      if (toolsRes.status !== 200) throw new Error(`packed mcp.tools failed (${toolsRes.status}): ${toolsRes.body}`)
      const tools = (JSON.parse(toolsRes.body) as { readonly data: ReadonlyArray<{ readonly name: string }> }).data

      if (!tools.some((t) => t.name === "bench_ping")) {
        throw new Error(`packed mcp.tools missing bench_ping: ${toolsRes.body}`)
      }

      const totalMs = performance.now() - totalStart
      const memBytes = rssBytes(srv.pid)

      return {
        startupMs: srv.startupMs,
        yamlAgentMs,
        firstScriptMs,
        firstMcpMs,
        totalMs,
        rssBytes: memBytes,
      }
    } finally {
      agent.destroy()
      await srv.stop()
    }
  } finally {
    await fs.rm(packedDir, { recursive: true, force: true })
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
    const id = seq++
    const spec = op.build(id, slot)
    const started = performance.now()
    const res = await client.call(spec)
    const elapsed = performance.now() - started

    if (res.status < 200 || res.status >= 300) {
      throw new Error(`operation ${op.name} failed with HTTP ${res.status}: ${res.body.slice(0, 300)}`)
    }

    op.verify?.(res.status, res.body, id, slot)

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

const gitCommit = (repoRoot: string) =>
  Bun.spawnSync({ cmd: ["git", "rev-parse", "--short", "HEAD"], cwd: repoRoot })
    .stdout.toString()
    .trim()

const formatSpread = (s: ReturnType<typeof spread>, unit: string) =>
  `${s.median.toFixed(1)}${unit} (${s.min.toFixed(1)}–${s.max.toFixed(1)})`

const main = async () => {
  const { values } = util.parseArgs({
    args: process.argv.slice(2),
    options: {
      "repo-root": { type: "string" },
      "work-dir": { type: "string" },
      "seed-only": { type: "boolean", default: false },
      "from-seed": { type: "string" },
      runs: { type: "string", default: "3" },
      calls: { type: "string", default: "200" },
      warmup: { type: "string", default: "20" },
      "workflow-calls": { type: "string", default: "60" },
      concurrency: { type: "string", default: "8" },
      "quiet-ms": { type: "string", default: "300000" },
      filter: { type: "string" },
      out: { type: "string" },
    },
  })

  const repoRoot = path.resolve(values["repo-root"] ?? path.resolve(import.meta.dirname, "..", "..", ".."))
  const runs = Number(values.runs)
  const calls = Number(values.calls)
  const warmup = Number(values.warmup)
  const workflowCalls = Number(values["workflow-calls"])
  const concurrency = Number(values.concurrency)
  const quietMs = Number(values["quiet-ms"])
  const filter = values.filter ? new RegExp(values.filter) : undefined
  const workParent = path.resolve(
    values["work-dir"] ?? path.join(os.homedir(), "Library", "Caches", "vibest-team", "bench"),
  )

  await fs.mkdir(workParent, { recursive: true, mode: 0o700 })

  let ownedSeedDir: string | undefined
  let seedDir: string
  let fixture: BenchFixture

  if (values["from-seed"]) {
    seedDir = path.resolve(values["from-seed"])
    fixture = JSON.parse(await fs.readFile(path.join(seedDir, "fixture.json"), "utf8")) as BenchFixture
  } else {
    const created = await fs.mkdtemp(path.join(workParent, "s"))
    seedDir = created
    ownedSeedDir = values["seed-only"] ? undefined : created

    try {
      const templateDirs = {
        vibestHome: path.join(seedDir, "v"),
        homeDir: path.join(seedDir, "h"),
        tmpDir: path.join(seedDir, "t"),
        zdotDir: path.join(seedDir, "z"),
        ceilingDir: seedDir,
      }

      const projectsRoot = path.join(seedDir, "p")
      console.log(`seeding template workspace in ${seedDir} ...`)
      const seedStart = performance.now()
      const { seedWorkspace } = await import("./seed.ts")

      fixture = await seedWorkspace({
        vibestHome: templateDirs.vibestHome,
        homeDir: templateDirs.homeDir,
        projectsRoot,
      })

      await seedSecretsThroughServer(repoRoot, templateDirs, fixture)
      await fs.writeFile(path.join(seedDir, "fixture.json"), `${JSON.stringify(fixture, null, 2)}\n`)

      console.log(
        `seeded in ${((performance.now() - seedStart) / 1000).toFixed(1)}s: ` +
          `projects=${fixture.counts.projects} sessions=${fixture.counts.sessions} ` +
          `(active=${fixture.counts.activeSessions}) messages=${fixture.counts.messages} ` +
          `issues=${fixture.counts.issues} automations=${fixture.counts.automations} ` +
          `attention=${fixture.counts.attention} events=${fixture.counts.events}`,
      )

      if (values["seed-only"]) {
        console.log(`SEED_DIR=${seedDir}`)

        return
      }
    } catch (err) {
      await fs.rm(created, { recursive: true, force: true })
      throw err
    }
  }

  const templateVibestHome = path.join(seedDir, "v")
  const templateHomeDir = path.join(seedDir, "h")
  const results: Array<RunResult> = []

  try {
    for (let r = 1; r <= runs; r++) {
      const runDir = await fs.mkdtemp(path.join(workParent, "r"))

      const dirs = {
        vibestHome: path.join(runDir, "v"),
        homeDir: path.join(runDir, "h"),
        tmpDir: path.join(runDir, "t"),
        zdotDir: path.join(runDir, "z"),
        ceilingDir: seedDir,
      }

      const secretOutputPrefix = path.join(runDir, "secret-out")

      try {
        await copyDirectory(templateVibestHome, dirs.vibestHome)
        await copyDirectory(templateHomeDir, dirs.homeDir)

        console.log(`\n=== Run ${r}/${runs} (commit ${gitCommit(repoRoot)}) ===`)
        const srv = await startServer(repoRoot, dirs)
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

          let rssPeakBytes = rssIdleStartBytes
          let polling = true
          let sampleError: unknown

          const peakSampler = (async () => {
            while (polling) {
              try {
                const current = rssBytes(srv.pid)

                if (current > rssPeakBytes) rssPeakBytes = current
              } catch (err) {
                sampleError = err
                polling = false

                return
              }

              await Bun.sleep(100)
            }
          })()

          const allOps = buildOperations(fixture, client, secretOutputPrefix)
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

          const workflowLifecycle = await measureWorkflowLifecycle(
            srv.socketPath,
            srv.protocol,
            client,
            fixture.sessions.workflowCreator,
            Math.min(warmup, 10),
            workflowCalls,
            concurrency,
          )

          console.log(
            `  workflow.lifecycle alone: start=${workflowLifecycle.alone.started.p50.toFixed(2)}ms ` +
              `finish=${workflowLifecycle.alone.finished.p50.toFixed(2)}ms wait=${workflowLifecycle.alone.waiting.p50.toFixed(2)}ms ` +
              `${workflowLifecycle.alone.perSecond.toFixed(1)}/s | ` +
              `c${concurrency}: start=${workflowLifecycle.concurrent.started.p50.toFixed(2)}ms ` +
              `finish=${workflowLifecycle.concurrent.finished.p50.toFixed(2)}ms wait=${workflowLifecycle.concurrent.waiting.p50.toFixed(2)}ms ` +
              `${workflowLifecycle.concurrent.perSecond.toFixed(1)}/s`,
          )

          polling = false
          await peakSampler

          if (sampleError !== undefined) throw sampleError
          agent.destroy()

          console.log(`RSS (c) peak during run: ${mib(rssPeakBytes)} MiB`)

          if (quietMs > 0) {
            console.log(`waiting ${(quietMs / 1000).toFixed(0)}s quiet after run ...`)
            await Bun.sleep(quietMs)
          }

          const rssQuietAfterBytes = rssBytes(srv.pid)
          console.log(`RSS (b) quiet after run: ${mib(rssQuietAfterBytes)} MiB`)

          await srv.stop()

          const packedStart = await measurePackedStart(
            repoRoot,
            workParent,
            templateVibestHome,
            templateHomeDir,
            seedDir,
          )

          console.log(
            `  packed.start: startup=${packedStart.startupMs.toFixed(1)}ms yaml=${packedStart.yamlAgentMs.toFixed(1)}ms ` +
              `script=${packedStart.firstScriptMs.toFixed(1)}ms mcp=${packedStart.firstMcpMs.toFixed(1)}ms ` +
              `total=${packedStart.totalMs.toFixed(1)}ms rss=${mib(packedStart.rssBytes)} MiB`,
          )

          results.push({
            run: r,
            startupMs: srv.startupMs,
            rssIdleStartBytes,
            rssPeakBytes,
            rssQuietAfterBytes,
            operations: opRuns,
            messageToEvent,
            workflowLifecycle,
            packedStart,
          })
        } finally {
          agent.destroy()
          await srv.stop()
        }
      } finally {
        await fs.rm(runDir, { recursive: true, force: true })
      }
    }
  } finally {
    if (ownedSeedDir !== undefined) await fs.rm(ownedSeedDir, { recursive: true, force: true })
  }

  const opNames = results[0]?.operations.map((o) => o.name) ?? []

  const output: BenchOutput = {
    measuredAt: new Date().toISOString(),
    commit: gitCommit(repoRoot),
    config: { runs, calls, warmup, concurrency, quietMs, workflowCalls },
    counts: fixture.counts,
    runs: results,
    summary: {
      startupMs: spread(results.map((r) => r.startupMs)),
      rssIdleStartMib: spread(results.map((r) => mib(r.rssIdleStartBytes))),
      rssPeakMib: spread(results.map((r) => mib(r.rssPeakBytes))),
      rssQuietAfterMib: spread(results.map((r) => mib(r.rssQuietAfterBytes))),
      packedStart: {
        startupMs: spread(results.map((r) => r.packedStart.startupMs)),
        yamlAgentMs: spread(results.map((r) => r.packedStart.yamlAgentMs)),
        firstScriptMs: spread(results.map((r) => r.packedStart.firstScriptMs)),
        firstMcpMs: spread(results.map((r) => r.packedStart.firstMcpMs)),
        totalMs: spread(results.map((r) => r.packedStart.totalMs)),
        rssMib: spread(results.map((r) => mib(r.packedStart.rssBytes))),
      },
      workflowLifecycle: {
        aloneStartedP50: spread(results.map((r) => r.workflowLifecycle.alone.started.p50)),
        aloneFinishedP50: spread(results.map((r) => r.workflowLifecycle.alone.finished.p50)),
        aloneWaitingP50: spread(results.map((r) => r.workflowLifecycle.alone.waiting.p50)),
        alonePerSecond: spread(results.map((r) => r.workflowLifecycle.alone.perSecond)),
        concurrentStartedP50: spread(results.map((r) => r.workflowLifecycle.concurrent.started.p50)),
        concurrentFinishedP50: spread(results.map((r) => r.workflowLifecycle.concurrent.finished.p50)),
        concurrentWaitingP50: spread(results.map((r) => r.workflowLifecycle.concurrent.waiting.p50)),
        concurrentPerSecond: spread(results.map((r) => r.workflowLifecycle.concurrent.perSecond)),
      },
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
  console.log(`Packed start total:   ${formatSpread(output.summary.packedStart.totalMs, " ms")}`)

  if (values.out) {
    await fs.mkdir(path.dirname(path.resolve(values.out)), { recursive: true })
    await fs.writeFile(values.out, `${JSON.stringify(output, null, 2)}\n`)
    console.log(`\nwrote ${values.out}`)
  }
}

await main()
