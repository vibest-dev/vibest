import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { assert } from "@effect/vitest"
import { probe } from "@vibest/client/client"
import { Context, Effect, Layer } from "effect"

import * as Platform from "#platform"

import { note } from "../../../tools/reap.ts"

const CLI_DIR = path.resolve(import.meta.dirname, "..")
export const RUST_BIN = path.join(CLI_DIR, "dist/vibest")
export const CLI_BIN = path.join(CLI_DIR, "dist/vibest-cli")
export const FORBIDDEN_FALLBACK = "/nonexistent-must-not-exec"
export const TIMEOUT = 60_000
const DAEMON_READY_TIMEOUT_MS = 15_000

const STRIPPED_ENV_PREFIXES = ["VIBEST_", "HERDR_", "HC_", "REX_", "XDG_", "GIT_CONFIG_"] as const
const STRIPPED_ENV_KEYS = new Set(["NO_COLOR", "FORCE_COLOR", "CLICOLOR", "CLICOLOR_FORCE"])

export interface ExecResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export interface ExecOptions {
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
  readonly stdin?: string | undefined
}

export interface ParityCase {
  readonly args: ReadonlyArray<string>
  readonly label?: string
  readonly cwd?: "repo" | "outside"
  readonly env?: Readonly<Record<string, string>>
  readonly stdin?: string
  readonly normalizeStdout?: (stdout: string) => string
}

export type ParityInput = ReadonlyArray<string> | ParityCase

export interface ParityEnvironment {
  readonly root: string
  readonly repo: string
  readonly outside: string
  readonly stoppedHome: string
  readonly baseEnv: Readonly<Record<string, string>>
}

export class ParityFixture extends Context.Service<ParityFixture, ParityEnvironment>()("test/ParityFixture") {}

function buildIsolatedEnv(root: string, vibestHome: string): Record<string, string> {
  const entries = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      !STRIPPED_ENV_KEYS.has(entry[0]) &&
      !STRIPPED_ENV_PREFIXES.some((prefix) => entry[0].startsWith(prefix)),
  )

  return Object.assign(Object.fromEntries(entries), {
    HOME: path.join(root, "u"),
    VIBEST_HOME: vibestHome,
    VIBEST_NO_UPDATE_CHECK: "1",
    TMPDIR: path.join(root, "tmp"),
    XDG_RUNTIME_DIR: path.join(root, "r"),
    XDG_CONFIG_HOME: path.join(root, "c"),
    XDG_STATE_HOME: path.join(root, "s"),
    XDG_CACHE_HOME: path.join(root, "k"),
    XDG_DATA_HOME: path.join(root, "d"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "vibest parity",
    GIT_AUTHOR_EMAIL: "parity@vibest.invalid",
    GIT_COMMITTER_NAME: "vibest parity",
    GIT_COMMITTER_EMAIL: "parity@vibest.invalid",
  })
}

export function runSyncChecked(
  bin: string,
  args: ReadonlyArray<string>,
  cwd: string,
  env: Readonly<Record<string, string>>,
) {
  const result = childProcess.spawnSync(bin, args, { cwd, env, encoding: "utf8" })

  if (result.status !== 0) {
    throw new Error(`${bin} ${args.join(" ")} failed (${result.status}): ${result.stderr || result.stdout}`)
  }
}

function initGitRepo(repoDir: string, root: string, env: Readonly<Record<string, string>>) {
  runSyncChecked("git", ["init", "-q", "-b", "main", repoDir], root, env)
  fs.writeFileSync(path.join(repoDir, "README.md"), "# parity\n")
  runSyncChecked("git", ["add", "README.md"], repoDir, env)
  runSyncChecked("git", ["commit", "-q", "-m", "init"], repoDir, env)
}

export function runBinary(
  bin: string,
  args: ReadonlyArray<string>,
  options: ExecOptions,
): Effect.Effect<ExecResult, Error> {
  return Effect.callback((resume) => {
    const child = childProcess.spawn(bin, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: [options.stdin !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    })

    const stdoutChunks: Array<Buffer> = []
    const stderrChunks: Array<Buffer> = []

    child.stdout?.on("data", (chunk: Buffer) => stdoutChunks.push(chunk))
    child.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk))
    child.on("error", (error) => resume(Effect.fail(error)))
    child.on("close", (code) =>
      resume(
        Effect.succeed({
          code: code ?? -1,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
        }),
      ),
    )

    if (options.stdin !== undefined && child.stdin !== null) {
      child.stdin.on("error", () => {})
      child.stdin.end(options.stdin)
    }

    return Effect.sync(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
    })
  })
}

function waitForDaemonReady(socketPath: string, daemon: childProcess.ChildProcess, logs: Array<string>) {
  return Effect.gen(function* () {
    const deadline = Date.now() + DAEMON_READY_TIMEOUT_MS

    while (Date.now() < deadline) {
      if (daemon.exitCode !== null || daemon.signalCode !== null) {
        return yield* Effect.fail(
          new Error(`vibestd exited early (${daemon.exitCode ?? daemon.signalCode}): ${logs.join("")}`),
        )
      }

      if (yield* probe(socketPath)) return

      yield* Effect.sleep("25 millis")
    }

    return yield* Effect.fail(new Error(`vibestd did not become ready at ${socketPath}: ${logs.join("")}`))
  })
}

function stopDaemon(daemon: childProcess.ChildProcess): Promise<void> {
  if (daemon.exitCode !== null || daemon.signalCode !== null) return Promise.resolve()

  return new Promise((resolve) => {
    const killTimer = setTimeout(() => {
      if (daemon.exitCode === null && daemon.signalCode === null) daemon.kill("SIGKILL")
    }, 3_000)

    killTimer.unref()
    daemon.once("exit", () => {
      clearTimeout(killTimer)
      resolve()
    })
    daemon.kill("SIGTERM")
  })
}

export const ParityFixtureLive = Layer.effect(
  ParityFixture,
  Effect.gen(function* () {
    assert.isTrue(fs.existsSync(RUST_BIN), `missing ${RUST_BIN}; run pnpm build first`)
    assert.isTrue(fs.existsSync(CLI_BIN), `missing ${CLI_BIN}; run pnpm build first`)

    const root = yield* Effect.acquireRelease(
      Effect.sync(() => fs.realpathSync(fs.mkdtempSync(path.join("/tmp", "vb-par-")))),
      (dir) => Effect.sync(() => fs.rmSync(dir, { recursive: true, force: true })),
    )

    const vibestHome = path.join(root, "h")
    const stoppedHome = path.join(root, "h-stopped")
    const repo = path.join(root, "repo")
    const archivedRepo = path.join(root, "archived-repo")
    const outside = path.join(root, "plain dir")
    const agentsDir = path.join(vibestHome, "agents")
    const socketPath = path.join(vibestHome, "vibest.sock")

    for (const sub of [
      "h",
      "h-stopped",
      "u",
      "tmp",
      "r",
      "c",
      "s",
      "k",
      "d",
      "repo",
      "archived-repo",
      "plain dir",
      "h/agents",
    ]) {
      fs.mkdirSync(path.join(root, sub), { recursive: true, mode: 0o700 })
    }

    fs.writeFileSync(path.join(agentsDir, "broken.md"), "not valid frontmatter\n")
    fs.writeFileSync(
      path.join(agentsDir, "custom.md"),
      "---\ndescription: Custom parity agent\n---\nYou are a parity test agent.\n",
    )

    const baseEnv = buildIsolatedEnv(root, vibestHome)
    initGitRepo(repo, root, baseEnv)
    initGitRepo(archivedRepo, root, baseEnv)

    const daemonLogs: Array<string> = []

    const daemon = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const child = childProcess.spawn(CLI_BIN, ["daemon", "--foreground"], {
          cwd: root,
          env: baseEnv,
          stdio: ["ignore", "pipe", "pipe"],
        })

        note(child.pid, "vibest-cli")
        child.stdout?.on("data", (chunk: Buffer) => daemonLogs.push(chunk.toString("utf8")))
        child.stderr?.on("data", (chunk: Buffer) => daemonLogs.push(chunk.toString("utf8")))

        return child
      }),
      (child) => Effect.promise(() => stopDaemon(child)),
    )

    yield* waitForDaemonReady(socketPath, daemon, daemonLogs)
    runSyncChecked(CLI_BIN, ["project", "add", "."], repo, baseEnv)
    runSyncChecked(CLI_BIN, ["project", "add", "."], archivedRepo, baseEnv)
    runSyncChecked(CLI_BIN, ["project", "archive", "."], archivedRepo, baseEnv)

    return { root, repo, outside, stoppedHome, baseEnv }
  }),
).pipe(Layer.provide(Platform.services))

export function envFor(
  fixture: ParityEnvironment,
  extra: Readonly<Record<string, string>> | undefined,
  lockNative: boolean,
) {
  const env = { ...fixture.baseEnv, ...extra }

  if (lockNative) env.VIBEST_CLI_EXEC = FORBIDDEN_FALLBACK

  return env
}

function toParityCase(input: ParityInput): ParityCase {
  return "args" in input ? input : { args: input }
}

function normalizeVolatileJson(output: string): string {
  return output
    .replace(/"id":"(tsk|att|aut)_[^"]+"/g, '"id":"<$1>"')
    .replace(/"removed":"(aut)_[^"]+"/g, '"removed":"<$1>"')
    .replace(/"number":\d+/g, '"number":<n>')
    .replace(/"(createdAt|updatedAt|resolvedAt|nextDueAt)":\d+/g, '"$1":<ts>')
}

export function normalizeStatusLoad(output: string): string {
  return output
    .replace(/("load":\{"sampledAt":)\d+/, "$1<ts>")
    .replace(/("cpu":\{"count":\d+,"utilization":)(?:null|-?\d+(?:\.\d+)?)/, "$1<pct>")
    .replace(/("memory":\{"total":\d+,"available":)\d+/, "$1<bytes>")
}

export function assertParityCases(inputs: ReadonlyArray<ParityInput>, lockNative = true) {
  return Effect.gen(function* () {
    const fixture = yield* ParityFixture

    yield* Effect.forEach(
      inputs,
      (raw) =>
        Effect.gen(function* () {
          const testCase = toParityCase(raw)
          const cwd = testCase.cwd === "outside" ? fixture.outside : fixture.repo

          const [rustResult, cliResult] = yield* Effect.all(
            [
              runBinary(RUST_BIN, testCase.args, {
                cwd,
                env: envFor(fixture, testCase.env, lockNative),
                stdin: testCase.stdin,
              }),
              runBinary(CLI_BIN, testCase.args, {
                cwd,
                env: envFor(fixture, testCase.env, false),
                stdin: testCase.stdin,
              }),
            ],
            { concurrency: 2 },
          )

          if (lockNative) assert.notInclude(rustResult.stderr, FORBIDDEN_FALLBACK)

          const normalize = testCase.normalizeStdout
          const actualRust = normalize ? { ...rustResult, stdout: normalize(rustResult.stdout) } : rustResult
          const actualCli = normalize ? { ...cliResult, stdout: normalize(cliResult.stdout) } : cliResult

          assert.deepStrictEqual(
            actualRust,
            actualCli,
            `parity mismatch for ${testCase.label ?? testCase.args.join(" ")}`,
          )
        }),
      { concurrency: 6 },
    )
  })
}

export function assertMutatingPair(rustArgs: ReadonlyArray<string>, cliArgs: ReadonlyArray<string>, label: string) {
  return Effect.gen(function* () {
    const fixture = yield* ParityFixture

    const rustResult = yield* runBinary(RUST_BIN, rustArgs, {
      cwd: fixture.repo,
      env: envFor(fixture, undefined, true),
    })

    const cliResult = yield* runBinary(CLI_BIN, cliArgs, {
      cwd: fixture.repo,
      env: envFor(fixture, undefined, false),
    })

    assert.strictEqual(rustResult.code, 0, `${label} rust failed: ${rustResult.stderr}`)
    assert.strictEqual(cliResult.code, 0, `${label} cli failed: ${cliResult.stderr}`)
    assert.strictEqual(rustResult.stderr, cliResult.stderr, `${label} stderr mismatch`)
    assert.strictEqual(
      normalizeVolatileJson(rustResult.stdout),
      normalizeVolatileJson(cliResult.stdout),
      `${label} JSON mismatch`,
    )

    return [rustResult, cliResult] as const
  })
}
