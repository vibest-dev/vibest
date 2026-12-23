import fs from "node:fs/promises"
import path from "node:path"

import { SqliteClient } from "@effect/sql-sqlite-bun"
import { binary } from "@vibest/cli/workspace"
import { Bus } from "@vibest/core/bus"
import { Database, SQL_NAMES } from "@vibest/core/database/database"
import { Identity } from "@vibest/core/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { Effect, Layer, Predicate, Schema } from "effect"
import { SecureRandom } from "effect/crypto"

const BENCH_RUNTIME = "bench"

export const identity = Schema.decodeUnknownSync(Identity.IdentityFile)({
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "bench",
  machine_id: null,
})

export const quantile = (xs: ReadonlyArray<number>, p: number) => {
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

export const cpuSeconds = (pid: number) => {
  const out = new TextDecoder().decode(Bun.spawnSync({ cmd: ["ps", "-p", String(pid), "-o", "utime=,stime="] }).stdout)
  const parts = out.trim().split(/\s+/)

  if (parts.length < 2) throw new Error(`ps ${pid}: ${JSON.stringify(out)}`)

  return clock(parts[0]!) + clock(parts[1]!)
}

const envFor = (home: string, userHome: string) => {
  const env: Record<string, string> = {}

  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || key.startsWith("VIBEST_") || key.startsWith("HERDR_")) continue
    env[key] = value
  }

  env.VIBEST_HOME = home
  env.HOME = userHome
  env.GIT_CONFIG_GLOBAL = "/dev/null"

  return env
}

export const run = async (cwd: string, argv: ReadonlyArray<string>, env: Record<string, string>) => {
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

const seed = (file: string, directory: string, n: number, conversationOf: (i: number) => string | null) =>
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
          harnessId: "claude",
          provider: null,
          model: null,
          harnessSessionId: conversationOf(i),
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
        Layer.provide(SecureRandom.layerWebCrypto),
        Layer.provide(Layer.succeed(Identity.Service, identity)),
        Layer.provide(SqliteClient.layer({ filename: file, disableWAL: true, ...SQL_NAMES })),
      ),
    ),
    Effect.scoped,
  )

export interface World {
  readonly home: string
  readonly userHome: string
  readonly directory: string
  readonly env: Record<string, string>
  readonly sessionIds: ReadonlyArray<string>
  readonly start: () => Promise<number>
  readonly stop: () => Promise<void>
}

export const inWorld = async (
  sessions: number,
  conversationOf: (i: number) => string | null,
  work: (world: World) => Promise<void>,
) => {
  if (!(await Bun.file(binary).exists())) throw new Error(`no ${binary}; run pnpm build first`)

  const root = await fs.realpath(await fs.mkdtemp(path.join("/tmp", "vbl-")))
  const home = path.join(root, "vibest")
  const userHome = path.join(root, "user")
  const repo = path.join(root, "repo")
  await fs.mkdir(home, { mode: 0o700 })
  await fs.mkdir(userHome)
  await fs.mkdir(repo)
  const env = envFor(home, userHome)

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
    const sessionIds = await Effect.runPromise(seed(path.join(home, "vibest.db"), directory, sessions, conversationOf))

    const start = async () => {
      const started = await run(directory, [binary, "server", "start"], env)

      if (started.code !== 0)
        throw new Error(`vibest server start exited ${started.code}: ${started.stderr || started.stdout}`)
      const pid = decodePidFile(await fs.readFile(path.join(home, "vibestd.json"), "utf8")).pid

      if (!Predicate.isNumber(pid)) throw new Error("vibestd.json has no pid")

      return pid
    }

    await work({ home, userHome, directory, env, sessionIds, start, stop: () => stop(home) })
  } finally {
    await stop(home)
    await fs.rm(root, { recursive: true, force: true })
  }
}
