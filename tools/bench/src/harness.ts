import fs from "node:fs/promises"
import http from "node:http"
import path from "node:path"

import { Schema } from "effect"

import type { RequestSpec } from "./operations.ts"
import type { BenchFixture } from "./seed.ts"

export const PROTOCOL_HEADER = "vibest-protocol"
export const SESSION_HEADER = "vibest-session-id"

const decodePing = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ protocol: Schema.Number })))

const decodeCredentialList = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })) }),
  ),
)

export const decodeFixture = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      identityId: Schema.String,
      primaryProjectId: Schema.String,
      primaryProjectDir: Schema.String,
      primaryWorktreeDir: Schema.String,
      primaryRemoteIdentity: Schema.String,
      managedWorktrees: Schema.Array(Schema.String),
      mutationProjectId: Schema.String,
      mutationProjectDir: Schema.String,
      sampleSecretFile: Schema.String,
      sessions: Schema.Struct({
        get: Schema.String,
        richLog: Schema.String,
        transcript: Schema.String,
        sendTarget: Schema.String,
        markSeen: Schema.String,
        linkFrom: Schema.String,
        linkTo: Schema.String,
        unlinkTo: Schema.String,
        inboxEmpty: Schema.String,
        inboxWait: Schema.String,
        hook: Schema.String,
        workflowCreator: Schema.String,
      }),
      issueId: Schema.String,
      attentionUiId: Schema.String,
      automationGetId: Schema.String,
      automationUpdateId: Schema.String,
      automationRunNowId: Schema.String,
      workflowRunId: Schema.String,
      credentialActivateId: Schema.String,
      counts: Schema.Struct({
        projects: Schema.Number,
        sessions: Schema.Number,
        activeSessions: Schema.Number,
        messages: Schema.Number,
        issues: Schema.Number,
        automations: Schema.Number,
        attention: Schema.Number,
        events: Schema.Number,
      }),
    }),
  ),
)

export interface ServerDirs {
  readonly vibestHome: string
  readonly homeDir: string
  readonly tmpDir: string
  readonly zdotDir: string
  readonly ceilingDir: string
}

export const rssBytes = (pid: number): number => {
  const proc = Bun.spawnSync({ cmd: ["ps", "-p", String(pid), "-o", "rss="] })

  if (proc.exitCode !== 0) throw new Error(`memory sample failed: ps exited ${proc.exitCode} for pid ${pid}`)
  const kib = Number(proc.stdout.toString().trim())

  if (!Number.isFinite(kib) || kib <= 0)
    throw new Error(`memory sample failed: unexpected rss for pid ${pid}: ${proc.stdout.toString()}`)

  return kib * 1024
}

export const copyDirectory = async (src: string, dest: string) => {
  await fs.rm(dest, { recursive: true, force: true })
  await fs.cp(src, dest, { recursive: true })
}

const serverEnv = (dirs: ServerDirs) => ({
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

export const unixRequest = (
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

export const startServer = async (repoRoot: string, dirs: ServerDirs) => {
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
          const parsed = decodePing(res.body)

          if (parsed.protocol <= 0) throw new Error(`invalid ping response: ${res.body}`)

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

export const seedSecretsThroughServer = async (repoRoot: string, templateDirs: ServerDirs, fixture: BenchFixture) => {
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
