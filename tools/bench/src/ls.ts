import fs from "node:fs/promises"
import path from "node:path"

import { SqliteClient } from "@effect/sql-sqlite-bun"
import { binary } from "@vibest/cli/workspace"
import { Bus } from "@vibest/core/bus"
import { Database, SQL_NAMES } from "@vibest/core/database/database"
import { Harnesses } from "@vibest/core/harness/registry"
import { Identity } from "@vibest/core/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { Effect, Layer, Predicate, Schema } from "effect"
import { SecureRandom } from "effect/crypto"

const sizes = [200, 1000]
const runs = 20
const defaultPageSize = 50
const idleMs = 15_000
const cpuMs = 60_000
const BENCH_RUNTIME = "bench"

const identity = Schema.decodeUnknownSync(Identity.IdentityFile)({
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "bench",
  machine_id: null,
})

const quantile = (xs: ReadonlyArray<number>, p: number) => {
  const s = [...xs].sort((a, b) => a - b)
  const rank = (p / 100) * (s.length - 1)
  const lo = Math.floor(rank)
  const hi = Math.ceil(rank)

  return s[lo]! * (1 - (rank - lo)) + s[hi]! * (rank - lo)
}

const clock = (text: string) => {
  const parts = text.split(":").map(Number)

  if (parts.some((n) => Number.isNaN(n))) throw new Error(`cpu time ${text}`)

  return parts.reduce((sum, n) => sum * 60 + n, 0)
}

const cpuSeconds = (pid: number) => {
  const out = new TextDecoder().decode(Bun.spawnSync({ cmd: ["ps", "-p", String(pid), "-o", "utime=,stime="] }).stdout)
  const parts = out.trim().split(/\s+/)

  if (parts.length < 2) throw new Error(`ps ${pid}: ${JSON.stringify(out)}`)

  return clock(parts[0]!) + clock(parts[1]!)
}

const envFor = (home: string) => {
  const env: Record<string, string> = {}

  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || key.startsWith("VIBEST_") || key.startsWith("HERDR_")) continue
    env[key] = value
  }

  env.VIBEST_HOME = home
  env.GIT_CONFIG_GLOBAL = "/dev/null"

  return env
}

const run = async (cwd: string, argv: ReadonlyArray<string>, env: Record<string, string>) => {
  const p = Bun.spawn([...argv], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })

  const [stdout, stderr, code] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
    p.exited,
  ])

  return { code, stdout, stderr }
}

const decodePidFile = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ pid: Schema.optional(Schema.Unknown) })),
)

const decodePage = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Array(Schema.Struct({ environmentId: Schema.Literal(identity.id), sessionId: Schema.String })),
      cursor: Schema.Struct({ next: Schema.optional(Schema.NullOr(Schema.NonEmptyString)) }),
      environments: Schema.Array(Schema.Unknown),
    }),
  ),
)

const stop = async (home: string) => {
  const text = await fs.readFile(path.join(home, "vibestd.json"), "utf8").catch(() => "")
  const pid = text === "" ? undefined : decodePidFile(text).pid

  if (!Predicate.isNumber(pid) || pid <= 0) return

  try {
    process.kill(pid, "SIGTERM")
  } catch {
    return
  }

  for (const deadline = Date.now() + 10_000; Date.now() < deadline; await Bun.sleep(100)) {
    try {
      process.kill(pid, 0)
    } catch {
      return
    }
  }

  try {
    process.kill(pid, "SIGKILL")
  } catch {}
}

const seed = (file: string, directory: string, n: number) =>
  Effect.gen(function* () {
    const projectStore = yield* ProjectStore.Service
    const sessionStore = yield* SessionStore.Service
    const project = yield* projectStore.createProject(directory, [])
    const now = Date.now()
    const sessionIds: Array<string> = []

    for (let i = 0; i < n; i++) {
      const id = yield* sessionStore.newSessionId

      const inserted = yield* sessionStore.insertSession(
        {
          id,
          agent: "general",
          name: `n${i}`,
          harnessId: "pi",
          provider: null,
          model: null,
          harnessSessionId: null,
          runtime: BENCH_RUNTIME,
          terminal: { id: `b${i}` },
          status: "unknown",
          startedAt: now,
          exitedAt: null,
          executionState: "none",
          executionPromptedAt: 0,
          createdAt: now,
          lastActiveAt: now,
        },
        project,
        { task: "seed" },
      )

      if (inserted !== true) return yield* Effect.die(`session ${i} was not inserted`)
      sessionIds.push(id)
    }

    return sessionIds
  }).pipe(
    Effect.provide(
      Layer.mergeAll(ProjectStore.layer, SessionStore.layer).pipe(
        Layer.provideMerge(Database.layer),
        Layer.provide(Projectors.layer),
        Layer.provide(Bus.layer),
        Layer.provide(SessionLive.layer),
        Layer.provide(Harnesses.layer),
        Layer.provide(SecureRandom.layerWebCrypto),
        Layer.provide(Layer.succeed(Identity.Service, identity)),
        Layer.provide(SqliteClient.layer({ filename: file, disableWAL: true, ...SQL_NAMES })),
      ),
    ),
    Effect.scoped,
  )

const time = async (cwd: string, env: Record<string, string>, sessionIds: ReadonlyArray<string>) => {
  const firstPage: Array<number> = []
  const traversal: Array<number> = []

  for (let i = 0; i < runs; i++) {
    const remaining = new Set(sessionIds)
    const cursors = new Set<string>()
    let cursor: string | undefined
    let elapsed = 0

    do {
      const args = cursor === undefined ? ["ls"] : ["ls", "--cursor", cursor]
      const started = performance.now()
      const r = await run(cwd, [binary, ...args], env)
      elapsed += performance.now() - started

      if (r.code !== 0)
        throw new Error(`vibest ${args.join(" ")} exited ${r.code}: ${r.stderr.trim() || r.stdout.trim()}`)

      if (cursor === undefined) firstPage.push(elapsed)
      const page = decodePage(r.stdout)
      const expected = Math.min(defaultPageSize, remaining.size)

      if (page.data.length !== expected) throw new Error(`vibest ls page listed ${page.data.length}, want ${expected}`)

      for (const { sessionId } of page.data) {
        if (!remaining.delete(sessionId)) throw new Error(`vibest ls repeated or unexpected session ${sessionId}`)
      }

      cursor = page.cursor.next ?? undefined

      if (cursor !== undefined) {
        if (remaining.size === 0 || cursors.has(cursor)) throw new Error(`vibest ls unexpected cursor ${cursor}`)
        cursors.add(cursor)
      }
    } while (cursor !== undefined)

    if (remaining.size > 0) throw new Error(`vibest ls missed ${remaining.size} sessions`)
    traversal.push(elapsed)
  }

  return { firstPage, traversal }
}

const one = async (n: number) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join("/tmp", "vbl-")))
  const home = path.join(root, "vibest")
  const repo = path.join(root, "repo")
  await fs.mkdir(home, { mode: 0o700 })
  await fs.mkdir(repo)
  const env = envFor(home)

  const git = {
    ...env,
    GIT_AUTHOR_NAME: "bench",
    GIT_AUTHOR_EMAIL: "bench@example.invalid",
    GIT_COMMITTER_NAME: "bench",
    GIT_COMMITTER_EMAIL: "bench@example.invalid",
  }

  try {
    for (const argv of [
      ["git", "init", "-q", "-b", "main", repo],
      ["git", "-C", repo, "commit", "-q", "--allow-empty", "-m", "init"],
    ]) {
      const r = await run(root, argv, git)

      if (r.code !== 0) throw new Error(`${argv.join(" ")}: ${r.stderr}`)
    }

    const directory = await fs.realpath(repo)
    await fs.writeFile(path.join(home, "identity.json"), `${JSON.stringify(identity)}\n`, { flag: "wx", mode: 0o600 })
    const sessionIds = await Effect.runPromise(seed(path.join(home, "vibest.db"), directory, n))
    const started = await run(directory, [binary, "server", "start"], env)

    if (started.code !== 0)
      throw new Error(`vibest server start exited ${started.code}: ${started.stderr || started.stdout}`)
    await Bun.sleep(idleMs)
    const { firstPage, traversal } = await time(directory, env, sessionIds)
    const pid = decodePidFile(await fs.readFile(path.join(home, "vibestd.json"), "utf8")).pid

    if (!Predicate.isNumber(pid)) throw new Error("vibestd.json has no pid")
    const before = cpuSeconds(pid)
    await Bun.sleep(cpuMs)
    const cpu = cpuSeconds(pid) - before

    const line = [
      `n=${n}`,
      `ls_first_page_median_ms=${quantile(firstPage, 50).toFixed(1)}`,
      `ls_first_page_p95_ms=${quantile(firstPage, 95).toFixed(1)}`,
      `ls_traversal_median_ms=${quantile(traversal, 50).toFixed(1)}`,
      `ls_traversal_p95_ms=${quantile(traversal, 95).toFixed(1)}`,
      `idle_cpu_s=${cpu.toFixed(3)}`,
    ].join(" ")

    console.log(line)

    return line
  } finally {
    await stop(home)
    await fs.rm(root, { recursive: true, force: true })
  }
}

if (!(await Bun.file(binary).exists())) {
  console.error(`no ${binary}; run pnpm build first`)
  process.exit(1)
}

for (const n of sizes) await one(n)
