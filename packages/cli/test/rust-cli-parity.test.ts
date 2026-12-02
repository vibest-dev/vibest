import childProcess from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"

import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest"
import { Effect } from "effect"

const CLI_DIR = path.resolve(import.meta.dirname, "..")
const RUST_BIN = path.join(CLI_DIR, "dist/vibest")
const CLI_BIN = path.join(CLI_DIR, "dist/vibest-cli")
const FORBIDDEN_FALLBACK = "/nonexistent-must-not-exec"
const TIMEOUT = 60_000
const DAEMON_READY_TIMEOUT_MS = 15_000

const STRIPPED_ENV_PREFIXES = ["VIBEST_", "HERDR_", "HC_", "REX_"] as const
const STRIPPED_ENV_KEYS = new Set(["NO_COLOR", "FORCE_COLOR", "CLICOLOR", "CLICOLOR_FORCE"])

interface ExecResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

interface ExecOptions {
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
  readonly stdin?: string
}

interface ParityCase {
  readonly args: ReadonlyArray<string>
  readonly label?: string
  readonly cwd?: "repo" | "outside"
  readonly env?: Readonly<Record<string, string>>
  readonly stdin?: string
}

type ParityInput = ReadonlyArray<string> | ParityCase

interface ParityFixture {
  readonly root: string
  readonly repo: string
  readonly outside: string
  readonly baseEnv: Readonly<Record<string, string>>
  readonly daemon: childProcess.ChildProcess
}

function buildIsolatedEnv(vibestHome: string, userHome: string, tmpDir: string): Record<string, string> {
  const entries = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      !STRIPPED_ENV_KEYS.has(entry[0]) &&
      !STRIPPED_ENV_PREFIXES.some((prefix) => entry[0].startsWith(prefix)),
  )

  return Object.assign(Object.fromEntries(entries), {
    HOME: userHome,
    VIBEST_HOME: vibestHome,
    VIBEST_NO_UPDATE_CHECK: "1",
    TMPDIR: tmpDir,
    GIT_AUTHOR_NAME: "vibest parity",
    GIT_AUTHOR_EMAIL: "parity@vibest.invalid",
    GIT_COMMITTER_NAME: "vibest parity",
    GIT_COMMITTER_EMAIL: "parity@vibest.invalid",
  })
}

function runSyncChecked(bin: string, args: ReadonlyArray<string>, cwd: string, env: Readonly<Record<string, string>>) {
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

function runBinary(bin: string, args: ReadonlyArray<string>, options: ExecOptions): Effect.Effect<ExecResult, Error> {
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

    if (options.stdin !== undefined && child.stdin !== null) child.stdin.end(options.stdin)
  })
}

function probeDaemon(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request({ socketPath, path: "/api/daemon/ping", method: "GET" }, (res) => {
      res.resume()
      res.on("end", () => resolve(res.statusCode === 200))
    })

    req.on("error", () => resolve(false))
    req.setTimeout(500, () => {
      req.destroy()
      resolve(false)
    })
    req.end()
  })
}

async function waitForDaemonReady(socketPath: string, daemon: childProcess.ChildProcess, logs: Array<string>) {
  const deadline = Date.now() + DAEMON_READY_TIMEOUT_MS

  while (Date.now() < deadline) {
    if (daemon.exitCode !== null) {
      throw new Error(`vibestd exited early with code ${daemon.exitCode}: ${logs.join("")}`)
    }

    if (await probeDaemon(socketPath)) return

    await new Promise((resolve) => setTimeout(resolve, 25))
  }

  throw new Error(`vibestd did not become ready at ${socketPath}: ${logs.join("")}`)
}

async function stopDaemon(daemon: childProcess.ChildProcess) {
  if (daemon.exitCode !== null || daemon.killed) return

  const exited = new Promise<void>((resolve) => daemon.once("close", () => resolve()))
  daemon.kill("SIGTERM")

  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 3_000)),
  ])

  if (timedOut && daemon.exitCode === null) {
    daemon.kill("SIGKILL")
    await exited
  }
}

async function createFixture(): Promise<ParityFixture> {
  assert.isTrue(fs.existsSync(RUST_BIN), `missing ${RUST_BIN}; run pnpm build first`)
  assert.isTrue(fs.existsSync(CLI_BIN), `missing ${CLI_BIN}; run pnpm build first`)

  const root = fs.realpathSync(fs.mkdtempSync(path.join("/tmp", "vb-par-")))
  const vibestHome = path.join(root, "h")
  const userHome = path.join(root, "u")
  const tmpDir = path.join(root, "tmp")
  const repo = path.join(root, "repo")
  const archivedRepo = path.join(root, "archived-repo")
  const outside = path.join(root, "plain dir")
  const agentsDir = path.join(vibestHome, "agents")
  const socketPath = path.join(vibestHome, "vibest.sock")

  for (const dir of [vibestHome, userHome, tmpDir, repo, archivedRepo, outside, agentsDir]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  }

  fs.writeFileSync(path.join(agentsDir, "broken.md"), "not valid frontmatter\n")
  fs.writeFileSync(
    path.join(agentsDir, "custom.md"),
    "---\ndescription: Custom parity agent\n---\nYou are a parity test agent.\n",
  )

  const baseEnv = buildIsolatedEnv(vibestHome, userHome, tmpDir)
  initGitRepo(repo, root, baseEnv)
  initGitRepo(archivedRepo, root, baseEnv)

  const daemonLogs: Array<string> = []

  const daemon = childProcess.spawn(CLI_BIN, ["daemon", "--foreground"], {
    cwd: root,
    env: baseEnv,
    stdio: ["ignore", "pipe", "pipe"],
  })

  daemon.stdout?.on("data", (chunk: Buffer) => daemonLogs.push(chunk.toString("utf8")))
  daemon.stderr?.on("data", (chunk: Buffer) => daemonLogs.push(chunk.toString("utf8")))

  try {
    await waitForDaemonReady(socketPath, daemon, daemonLogs)
    runSyncChecked(CLI_BIN, ["project", "add", "."], repo, baseEnv)
    runSyncChecked(CLI_BIN, ["project", "add", "."], archivedRepo, baseEnv)
    runSyncChecked(CLI_BIN, ["project", "archive", "."], archivedRepo, baseEnv)
  } catch (error) {
    await stopDaemon(daemon)
    fs.rmSync(root, { recursive: true, force: true })
    throw error
  }

  return { root, repo, outside, baseEnv, daemon }
}

function envFor(fixture: ParityFixture, extra: Readonly<Record<string, string>> | undefined, lockNative: boolean) {
  const env = { ...fixture.baseEnv, ...extra }

  if (lockNative) env.VIBEST_CLI_EXEC = FORBIDDEN_FALLBACK

  return env
}

function toParityCase(input: ParityInput): ParityCase {
  return "args" in input ? input : { args: input }
}

function assertParityCases(
  fixture: ParityFixture,
  inputs: ReadonlyArray<ParityInput>,
  lockNative = true,
): Effect.Effect<void, Error> {
  return Effect.forEach(
    inputs,
    (raw) =>
      Effect.gen(function* () {
        const testCase = toParityCase(raw)
        const cwd = testCase.cwd === "outside" ? fixture.outside : fixture.repo
        const stdinOpt = testCase.stdin !== undefined ? { stdin: testCase.stdin } : {}

        const [rustResult, cliResult] = yield* Effect.all(
          [
            runBinary(RUST_BIN, testCase.args, { cwd, env: envFor(fixture, testCase.env, lockNative), ...stdinOpt }),
            runBinary(CLI_BIN, testCase.args, { cwd, env: envFor(fixture, testCase.env, false), ...stdinOpt }),
          ],
          { concurrency: 2 },
        )

        if (lockNative) assert.notInclude(rustResult.stderr, FORBIDDEN_FALLBACK)

        assert.deepStrictEqual(
          rustResult,
          cliResult,
          `parity mismatch for ${testCase.label ?? testCase.args.join(" ")}`,
        )
      }),
    { concurrency: 6 },
  )
}

function assertMutatingPair(
  fixture: ParityFixture,
  rustArgs: ReadonlyArray<string>,
  cliArgs: ReadonlyArray<string>,
  normalize: (output: string) => string,
  label: string,
): Effect.Effect<readonly [ExecResult, ExecResult], Error> {
  return Effect.gen(function* () {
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
    assert.strictEqual(normalize(rustResult.stdout), normalize(cliResult.stdout), `${label} JSON mismatch`)

    return [rustResult, cliResult] as const
  })
}

function normalizeTaskJson(output: string): string {
  return output
    .replace(/"id":"tsk_[^"]+"/g, '"id":"<tsk>"')
    .replace(/"number":\d+/g, '"number":<n>')
    .replace(/"(createdAt|updatedAt)":\d+/g, '"$1":<ts>')
}

function normalizeAttentionJson(output: string): string {
  return output
    .replace(/"id":"att_[^"]+"/g, '"id":"<att>"')
    .replace(/"(createdAt|updatedAt|resolvedAt)":\d+/g, '"$1":<ts>')
}

describe("Real-environment Effect CLI vs Rust CLI byte-for-byte parity", () => {
  let fixture: ParityFixture

  beforeAll(async () => {
    fixture = await createFixture()
  }, TIMEOUT)

  afterAll(async () => {
    if (!fixture) return

    try {
      await stopDaemon(fixture.daemon)
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true })
    }
  }, TIMEOUT)

  it.effect(
    "matches byte-for-byte on global version flags natively without fallback",
    () => assertParityCases(fixture, [["--version"], ["-v"]]),
    TIMEOUT,
  )

  it.effect(
    "matches byte-for-byte on all Wave 3.1 read commands natively without fallback",
    () =>
      Effect.gen(function* () {
        yield* assertParityCases(fixture, [
          ["ls"],
          ["ls", "-a"],
          ["ls", "--all"],
          ["ls", "--no-all"],
          { args: ["ls"], cwd: "outside", label: "ls outside repo" },
          { args: ["ls"], env: { VIBEST_SESSION_ID: "ses_parity123" }, label: "ls unknown session caller" },
          ["project", "ls"],
          ["project", "ls", "--all"],
          ["project", "ls", "--no-all"],
          { args: ["project", "ls"], env: { VIBEST_SESSION_ID: "ses_parity123" }, label: "project ls forbidden" },
          ["project", "get"],
          { args: ["project", "get"], cwd: "outside", label: "project get outside repo" },
          ["result", "ses_missing"],
          ["result", "ses/missing?x#1"],
          ["result", "--", "-missing"],
          ["result", "--machine", "unknown", "ses_missing"],
          ["result", "--machine", "my box", "ses_missing"],
          { args: ["result", "ses_missing"], cwd: "outside", label: "result outside repo" },
          ["peek", "ses_missing"],
          ["peek", "ses/missing?x#1"],
          ["peek", "-n", "10", "ses_missing"],
          ["peek", "--lines=20", "ses_missing"],
          ["peek", "-n", "-1", "ses_missing"],
          ["peek", "--machine", "unknown", "ses_missing"],
        ])

        const nativeEnv = envFor(fixture, undefined, true)
        const activeOut = yield* runBinary(RUST_BIN, ["project", "ls"], { cwd: fixture.repo, env: nativeEnv })
        const allOut = yield* runBinary(RUST_BIN, ["project", "ls", "--all"], { cwd: fixture.repo, env: nativeEnv })
        const active = JSON.parse(activeOut.stdout) as ReadonlyArray<unknown>
        const all = JSON.parse(allOut.stdout) as ReadonlyArray<unknown>

        assert.strictEqual(active.length, 1)
        assert.strictEqual(all.length, 2)
      }),
    TIMEOUT,
  )

  it.effect(
    "matches byte-for-byte on all Wave 3.2 session action commands natively without fallback",
    () =>
      assertParityCases(fixture, [
        ["send", "ses_missing", "hello"],
        ["send", "ses/missing?x", "hello"],
        ["send", "ses_missing", ""],
        ["send", "ses_missing", "   "],
        { args: ["send", "ses_missing", "-"], stdin: "hello from stdin\n", label: "send stdin" },
        { args: ["send", "ses_missing", "-"], stdin: "", label: "send zero-byte stdin" },
        { args: ["send", "ses_missing", "-"], stdin: "  \n", label: "send whitespace stdin" },
        ["send", "--machine", "unknown", "ses_missing", "hi"],
        ["send", "ses_missing", "--", "-leading-dash"],
        ["interrupt", "ses_missing"],
        ["interrupt", "--machine", "unknown", "ses_missing"],
        ["stop", "ses_missing"],
        ["stop", "--machine", "unknown", "ses_missing"],
        ["archive", "ses_missing"],
        ["archive", "--keep-worktree", "ses_missing"],
        ["archive", "--no-keep-worktree", "ses_missing"],
        ["archive", "--machine", "unknown", "ses_missing"],
      ]),
    TIMEOUT,
  )

  it.effect(
    "matches byte-for-byte on Wave 3.3 task create, ls, get, and update natively without fallback",
    () =>
      Effect.gen(function* () {
        const createArgs = [
          "task",
          "create",
          "Parity task",
          "--status",
          "todo",
          "--artifact",
          "artifacts/spec.md",
          "--artifact=artifacts/extra.md",
        ]

        const [rustCreate, cliCreate] = yield* assertMutatingPair(
          fixture,
          createArgs,
          createArgs,
          normalizeTaskJson,
          "task create",
        )

        const rustTask = JSON.parse(rustCreate.stdout) as { readonly number: number }
        const cliTask = JSON.parse(cliCreate.stdout) as { readonly number: number }

        yield* assertParityCases(fixture, [
          ["task", "ls"],
          ["task", "ls", "--status", "todo"],
          ["task", "ls", "--status", "done"],
          { args: ["task", "ls"], cwd: "outside", label: "task ls outside repo" },
          ["task", "get", String(rustTask.number)],
          ["task", "get", `T-${rustTask.number}`],
          ["task", "get", "tsk_"],
          ["task", "get", "a/b"],
          ["task", "get", "999"],
          ["task", "create", "   "],
          { args: ["task", "create", "Outside"], cwd: "outside", label: "task create outside repo" },
          ["task", "update", "tsk_", "--status", "done"],
          ["task", "update", "999", "--status", "done"],
        ])

        const updateTail = [
          "--title",
          "Updated parity task",
          "--status",
          "in_progress",
          "--add-artifact",
          "artifacts/plan.md",
          "--remove-artifact",
          "artifacts/spec.md",
        ]

        yield* assertMutatingPair(
          fixture,
          ["task", "update", String(rustTask.number), ...updateTail],
          ["task", "update", String(cliTask.number), ...updateTail],
          normalizeTaskJson,
          "task update",
        )

        yield* assertParityCases(fixture, [["task", "ls", "--status", "in_progress"]])
      }),
    TIMEOUT,
  )

  it.effect(
    "matches byte-for-byte on Wave 3.3 attention open, ls, get, reply, and resolve natively without fallback",
    () =>
      Effect.gen(function* () {
        const openArgs = ["attention", "open", "Need parity decision", "--task", "1"]

        const [rustOpen, cliOpen] = yield* assertMutatingPair(
          fixture,
          openArgs,
          openArgs,
          normalizeAttentionJson,
          "attention open",
        )

        const rustItem = JSON.parse(rustOpen.stdout) as { readonly id: string }
        const cliItem = JSON.parse(cliOpen.stdout) as { readonly id: string }

        yield* assertParityCases(fixture, [
          ["attention", "ls"],
          ["attention", "ls", "--all"],
          ["attention", "get", rustItem.id],
          ["attention", "get", "att_"],
          ["attention", "get", "att_missing"],
          ["attention", "open", "   "],
          ["attention", "open", "Need help", "--task", "tsk_"],
          ["attention", "open", "Need help", "--task", "999"],
          { args: ["attention", "open", "Outside"], cwd: "outside", label: "attention open outside repo" },
          ["attention", "reply", rustItem.id, ""],
          ["attention", "reply", rustItem.id, "   "],
          ["attention", "reply", rustItem.id, "Approved"],
          ["attention", "reply", "att_", "Approved"],
          ["attention", "reply", "att_missing", "Approved"],
          ["attention", "resolve"],
          ["attention", "resolve", "att_"],
          ["attention", "resolve", "att_missing"],
        ])

        yield* assertMutatingPair(
          fixture,
          ["attention", "resolve", rustItem.id],
          ["attention", "resolve", cliItem.id],
          normalizeAttentionJson,
          "attention resolve",
        )

        yield* assertParityCases(fixture, [
          ["attention", "resolve", "--all"],
          ["attention", "ls"],
          ["attention", "ls", "--all"],
        ])
      }),
    TIMEOUT,
  )

  it.effect(
    "matches byte-for-byte on Wave 3.3 resource list commands natively without fallback",
    () =>
      Effect.gen(function* () {
        yield* assertParityCases(fixture, [
          ["harness", "ls"],
          ["harness", "ls", "--machine", "unknown"],
          ["agent", "ls"],
          ["agent", "ls", "--machine", "unknown"],
          ["plugin", "ls"],
          ["worktree", "ls"],
          { args: ["worktree", "ls"], cwd: "outside", label: "worktree ls outside repo" },
          {
            args: ["worktree", "ls", "--project", fixture.repo],
            cwd: "outside",
            label: "worktree ls --project <repo>",
          },
          { args: ["worktree", "ls", "--project", "../repo"], cwd: "outside", label: "worktree ls --project ../repo" },
          ["worktree", "ls", "--project", "."],
          ["worktree", "ls", "--project", "prj_missing1234"],
          ["worktree", "ls", "--machine", "unknown"],
        ])

        const agentListing = yield* runBinary(RUST_BIN, ["agent", "ls"], {
          cwd: fixture.repo,
          env: envFor(fixture, undefined, true),
        })

        const parsed = JSON.parse(agentListing.stdout) as {
          readonly agents: ReadonlyArray<{ readonly id: string }>
          readonly invalid: ReadonlyArray<{ readonly id?: string }>
        }

        assert.isTrue(parsed.agents.some((agent) => agent.id === "custom"))
        assert.isTrue(parsed.invalid.some((entry) => entry.id === "broken"))
      }),
    TIMEOUT,
  )

  it.effect(
    "matches byte-for-byte on usage and argument error baselines before Wave 4.3",
    () =>
      assertParityCases(
        fixture,
        [
          ["skill", "list"],
          ["nonexistent"],
          ["ls", "--bogus"],
          ["task", "ls", "--bogus"],
          ["result"],
          ["send"],
          ["send", "ses_1"],
          ["task", "get"],
          ["task", "ls", "--status", "bogus"],
          ["--completions", "bogus"],
          ["peek", "ses_1", "-n", "9007199254740992"],
          ["peek", "ses_1", "-n", "-1"],
          ["peek", "ses_1", "-n", "abc"],
          ["peek", "ses_1", "-n", "1.5"],
          ["peek", "ses_1", "-n"],
          ["ls", "extra"],
          ["project", "get", "extra"],
          ["ls", "--all=True"],
          ["--help", "--help"],
          ["ls", "-a", "-a"],
          ["peek", "ses_1", "-n", "5", "-n", "6"],
          { args: ["attention", "reply", "att_missing", "-"], stdin: "hello\n", label: "attention reply stdin" },
          ["send", "", "hi"],
          ["result", "--machine", "", "ses_1"],
        ],
        false,
      ),
    TIMEOUT,
  )
})
