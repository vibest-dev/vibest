import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { assert, layer } from "@effect/vitest"
import { probe } from "@vibest/client/client"
import { Context, Effect, Layer } from "effect"

import * as Platform from "#platform"

import { note } from "../../../tools/reap.ts"

const CLI_DIR = path.resolve(import.meta.dirname, "..")
const RUST_BIN = path.join(CLI_DIR, "dist/vibest")
const CLI_BIN = path.join(CLI_DIR, "dist/vibest-cli")
const FORBIDDEN_FALLBACK = "/nonexistent-must-not-exec"
const TIMEOUT = 60_000
const DAEMON_READY_TIMEOUT_MS = 15_000

const STRIPPED_ENV_PREFIXES = ["VIBEST_", "HERDR_", "HC_", "REX_", "XDG_", "GIT_CONFIG_"] as const
const STRIPPED_ENV_KEYS = new Set(["NO_COLOR", "FORCE_COLOR", "CLICOLOR", "CLICOLOR_FORCE"])

interface ExecResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

interface ExecOptions {
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
  readonly stdin?: string | undefined
}

interface ParityCase {
  readonly args: ReadonlyArray<string>
  readonly label?: string
  readonly cwd?: "repo" | "outside"
  readonly env?: Readonly<Record<string, string>>
  readonly stdin?: string
  readonly normalizeStdout?: (stdout: string) => string
}

type ParityInput = ReadonlyArray<string> | ParityCase

interface ParityEnvironment {
  readonly root: string
  readonly repo: string
  readonly outside: string
  readonly stoppedHome: string
  readonly baseEnv: Readonly<Record<string, string>>
}

class ParityFixture extends Context.Service<ParityFixture, ParityEnvironment>()("test/ParityFixture") {}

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

const ParityFixtureLive = Layer.effect(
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

function envFor(fixture: ParityEnvironment, extra: Readonly<Record<string, string>> | undefined, lockNative: boolean) {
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

function normalizeStatusLoad(output: string): string {
  return output
    .replace(/("load":\{"sampledAt":)\d+/, "$1<ts>")
    .replace(/("cpu":\{"count":\d+,"utilization":)(?:null|-?\d+(?:\.\d+)?)/, "$1<pct>")
    .replace(/("memory":\{"total":\d+,"available":)\d+/, "$1<bytes>")
}

function assertParityCases(inputs: ReadonlyArray<ParityInput>, lockNative = true) {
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

function assertMutatingPair(rustArgs: ReadonlyArray<string>, cliArgs: ReadonlyArray<string>, label: string) {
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

layer(ParityFixtureLive, { excludeTestServices: true, timeout: TIMEOUT })(
  "Real-environment Effect CLI vs Rust CLI byte-for-byte parity",
  (it) => {
    it.effect(
      "matches byte-for-byte on global version flags natively without fallback",
      () => assertParityCases([["--version"], ["-v"]]),
      TIMEOUT,
    )

    it.effect(
      "matches byte-for-byte on all Wave 3.1 read commands natively without fallback",
      () =>
        Effect.gen(function* () {
          const fixture = yield* ParityFixture

          yield* assertParityCases([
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
        assertParityCases([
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

          const [rustCreate, cliCreate] = yield* assertMutatingPair(createArgs, createArgs, "task create")
          const rustTask = JSON.parse(rustCreate.stdout) as { readonly number: number }
          const cliTask = JSON.parse(cliCreate.stdout) as { readonly number: number }

          yield* assertParityCases([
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
            ["task", "update", String(rustTask.number), ...updateTail],
            ["task", "update", String(cliTask.number), ...updateTail],
            "task update",
          )

          yield* assertParityCases([["task", "ls", "--status", "in_progress"]])
        }),
      TIMEOUT,
    )

    it.effect(
      "matches byte-for-byte on Wave 3.3 attention open, ls, get, reply, and resolve natively without fallback",
      () =>
        Effect.gen(function* () {
          const fixture = yield* ParityFixture
          const cliEnv = envFor(fixture, undefined, false)

          const firstTask = yield* runBinary(CLI_BIN, ["task", "create", "Attention task A"], {
            cwd: fixture.repo,
            env: cliEnv,
          })

          const secondTask = yield* runBinary(CLI_BIN, ["task", "create", "Attention task B"], {
            cwd: fixture.repo,
            env: cliEnv,
          })

          assert.strictEqual(firstTask.code, 0, firstTask.stderr)
          assert.strictEqual(secondTask.code, 0, secondTask.stderr)

          const taskRef = String((JSON.parse(firstTask.stdout) as { readonly number: number }).number)
          const openArgs = ["attention", "open", "Need parity decision", "--task", taskRef]
          const [rustOpen, cliOpen] = yield* assertMutatingPair(openArgs, openArgs, "attention open")
          const rustItem = JSON.parse(rustOpen.stdout) as { readonly id: string }
          const cliItem = JSON.parse(cliOpen.stdout) as { readonly id: string }

          yield* assertParityCases([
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
            ["attention", "resolve", rustItem.id],
            ["attention", "resolve", cliItem.id],
            "attention resolve",
          )

          yield* assertParityCases([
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
          const fixture = yield* ParityFixture

          yield* assertParityCases([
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
            {
              args: ["worktree", "ls", "--project", "../repo"],
              cwd: "outside",
              label: "worktree ls --project ../repo",
            },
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
      "matches byte-for-byte on Wave 4.3b session link/unlink, event ls, automation, mcp, and machine commands natively without fallback",
      () =>
        Effect.gen(function* () {
          const fixture = yield* ParityFixture
          const cliEnv = envFor(fixture, undefined, false)

          yield* assertParityCases([
            ["session", "link", "--chain", "--to", "ses_2", "ses_1"],
            ["session", "unlink", "--to-machine", "mini", "ses_1"],
            ["session", "link", "ses_missing1", "ses_missing2"],
            ["session", "unlink", "ses_missing1", "ses_missing2"],
            ["session", "link", "--chain", "ses_missing1", "ses_missing2"],
            ["session", "link", "--to", "ses_missing2", "ses_missing1"],
            ["session", "link", "--machine", "unknown", "ses_missing1", "ses_missing2"],
            ["session", "link", "--to", "ses_missing2", "--to-machine", "unknown", "ses_missing1"],
            {
              args: ["session", "link", "ses_missing1", "ses_missing2"],
              cwd: "outside",
              label: "session link outside",
            },
            ["event", "ls"],
            { args: ["event", "ls"], env: { VIBEST_SESSION_ID: "ses_parity123" }, label: "event ls forbidden" },
            ["event", "ls", "--after", "0"],
            ["event", "ls", "--session", "ses_missing"],
            ["event", "ls", "--session", "ses_missing", "--after", "1"],
            ["mcp", "ls"],
            ["mcp", "ls", "--types"],
            ["mcp", "ls", "--events", "--skills"],
            ["mcp", "ls", "--events", "--types"],
            ["mcp", "ls", "srv", "tool", "--types"],
            ["mcp", "ls", "--events"],
            ["mcp", "ls", "--skills"],
            ["mcp", "ls", "missing-server"],
            ["mcp", "ls", "missing-server", "missing-tool"],
            ["mcp", "ls", "missing-server", "--events"],
            ["mcp", "ls", "missing-server", "--skills"],
            ["mcp", "remove", "missing-server"],
            ["mcp", "rm", "missing-server"],
            {
              args: ["mcp", "rm", "missing-server"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "mcp rm forbidden",
            },
            ["machine", "ls"],
            { args: ["machine", "ls"], env: { VIBEST_SESSION_ID: "ses_parity123" }, label: "machine ls forbidden" },
            ["machine", "remove", "missing-box"],
            ["machine", "rm", "missing-box"],
            {
              args: ["machine", "rm", "missing-box"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "machine rm forbidden",
            },
          ])

          const createAutoArgs = [
            "automation",
            "create",
            "Parity job",
            "--every",
            "1 hour",
            "--prompt",
            "ping",
            "--agent",
            "general",
          ]

          const firstAuto = yield* runBinary(CLI_BIN, createAutoArgs, { cwd: fixture.repo, env: cliEnv })
          const secondAuto = yield* runBinary(CLI_BIN, createAutoArgs, { cwd: fixture.repo, env: cliEnv })

          assert.strictEqual(firstAuto.code, 0, firstAuto.stderr)
          assert.strictEqual(secondAuto.code, 0, secondAuto.stderr)

          const rustAuto = JSON.parse(firstAuto.stdout) as { readonly id: string }
          const cliAuto = JSON.parse(secondAuto.stdout) as { readonly id: string }

          yield* assertParityCases([
            ["automation", "ls"],
            ["automation", "ls", "--status", "active"],
            ["automation", "ls", "--status", "paused"],
            ["automation", "ls", "--session", "ses_none"],
            ["automation", "pause", "aut_missing"],
            ["automation", "resume", "aut_missing"],
            ["automation", "remove", "aut_missing"],
            ["automation", "rm", "aut_missing"],
          ])

          yield* assertMutatingPair(
            ["automation", "pause", rustAuto.id],
            ["automation", "pause", cliAuto.id],
            "automation pause",
          )

          yield* assertParityCases([["automation", "ls", "--status", "paused"]])

          yield* assertMutatingPair(
            ["automation", "resume", rustAuto.id],
            ["automation", "resume", cliAuto.id],
            "automation resume",
          )

          yield* assertMutatingPair(
            ["automation", "rm", rustAuto.id],
            ["automation", "rm", cliAuto.id],
            "automation rm",
          )

          yield* assertParityCases([["automation", "ls"]])
        }),
      TIMEOUT,
    )

    it.effect(
      "matches byte-for-byte on usage errors, Did-you-mean suggestions, and help precedence natively without fallback",
      () =>
        assertParityCases([
          ["skill", "list"],
          ["nonexistent"],
          ["mcp", "r"],
          ["ls", "--al"],
          ["ls", "--no-al"],
          ["ls", "--bogus"],
          ["ls", "--bogus", "--bogus2"],
          ["task", "ls", "--bogus"],
          ["update", "--restart-agents-afte"],
          ["result"],
          ["send"],
          ["send", "ses_1"],
          ["send", "ses_1", "--machine", "a", "--machine", "b"],
          ["task", "get"],
          ["task", "ls", "--status", "bogus"],
          ["task", "ls", "--status", ""],
          ["--completions"],
          ["--completions", "bogus"],
          ["--completions", "zsh", "--completions", "bash"],
          ["--completions", "--bogus"],
          ["completion", "tcsh"],
          ["completion", "powershell"],
          ["peek", "-n", "abc"],
          ["peek", "ses_1", "-n", "9007199254740992"],
          ["peek", "ses_1", "-n", "abc"],
          ["peek", "ses_1", "-n", "1.5"],
          ["peek", "ses_1", "-n", "1."],
          ["peek", "ses_1", "-n", ""],
          ["peek", "ses_1", "-n"],
          ["ls", "extra"],
          ["ls", "a", "b"],
          ["project", "get", "extra"],
          ["project", "create"],
          ["project", "create", "dir1"],
          ["ls", "--all=True"],
          ["ls", "--no-all=false"],
          ["ls", "--no-all", "true"],
          ["ls", "-a", "-a"],
          ["peek", "ses_1", "-n", "5", "-n", "6"],
          ["--help", "--help"],
          ["-h", "-h"],
          ["ls", "-h", "--help"],
          ["--new", "ls"],
          ["run", "--env", "bad", "hi"],
          ["run", "--env", "a=", "hi"],
          ["ls", "--log-level", "bogus"],
          ["nonexistent", "--help"],
          ["skill", "list", "--help"],
          ["--completions", "zsh", "--help"],
          ["ls", "--unknown", "--help"],
          ["ls", "-xh"],
          ["--new", "True", "ls", "--help"],
        ]),
      TIMEOUT,
    )

    it.effect(
      "matches byte-for-byte on skill ls, skill get, skill path, completion, and status (running and stopped daemon) natively without fallback",
      () =>
        Effect.gen(function* () {
          const fixture = yield* ParityFixture

          yield* assertParityCases([
            ["skill", "ls"],
            { args: ["skill", "ls"], cwd: "outside", label: "skill ls outside repo" },
            ["skill", "get", "core"],
            ["skill", "get", "delegate"],
            ["skill", "get", "mcp"],
            ["skill", "get", "pipeline"],
            ["skill", "get", "nonexistent"],
            ["skill", "get", "../core"],
            ["skill", "get", ""],
            ["skill", "path"],
            { args: ["skill", "path"], cwd: "outside", label: "skill path outside repo" },
            ["skill", "path", "core"],
            ["skill", "path", "delegate"],
            ["skill", "path", "mcp"],
            ["skill", "path", "pipeline"],
            ["skill", "path", "nonexistent"],
            ["skill", "path", "../core"],
            ["skill", "path", ""],
            ["completion", "bash"],
            ["completion", "zsh"],
            ["completion", "fish"],
            ["completion"],
            { args: ["status"], normalizeStdout: normalizeStatusLoad },
            { args: ["status"], cwd: "outside", label: "status outside repo", normalizeStdout: normalizeStatusLoad },
            {
              args: ["status"],
              env: { VIBEST_SESSION_ID: "ses_parity123" },
              label: "status inside session",
              normalizeStdout: normalizeStatusLoad,
            },
            {
              args: ["status"],
              env: { VIBEST_HOME: fixture.stoppedHome },
              label: "status stopped daemon",
            },
          ])

          const stopped = yield* runBinary(RUST_BIN, ["status"], {
            cwd: fixture.repo,
            env: envFor(fixture, { VIBEST_HOME: fixture.stoppedHome }, true),
          })

          const running = yield* runBinary(RUST_BIN, ["status"], {
            cwd: fixture.repo,
            env: envFor(fixture, undefined, true),
          })

          assert.strictEqual(
            (JSON.parse(stopped.stdout) as { daemon: { status: string } }).daemon.status,
            "not running",
          )
          assert.strictEqual((JSON.parse(running.stdout) as { daemon: { status: string } }).daemon.status, "running")

          const stoppedRoot = yield* runBinary(RUST_BIN, ["skill", "path"], {
            cwd: fixture.outside,
            env: envFor(fixture, { VIBEST_HOME: fixture.stoppedHome }, true),
          })

          const stoppedCore = yield* runBinary(RUST_BIN, ["skill", "path", "core"], {
            cwd: fixture.outside,
            env: envFor(fixture, { VIBEST_HOME: fixture.stoppedHome }, true),
          })

          assert.strictEqual(stoppedRoot.code, 0, stoppedRoot.stderr)
          assert.strictEqual(stoppedCore.code, 0, stoppedCore.stderr)
          assert.strictEqual(stoppedRoot.stderr, "")
          assert.strictEqual(stoppedCore.stderr, "")
          assert.strictEqual(stoppedCore.stdout.trim(), path.join(stoppedRoot.stdout.trim(), "core"))
          assert.isTrue(fs.existsSync(path.join(stoppedCore.stdout.trim(), "SKILL.md")))
        }),
      TIMEOUT,
    )

    it.effect(
      "matches byte-for-byte on Wave 5.1a run, event ls --follow, agent get, harness models, and harness usage natively without fallback",
      () =>
        Effect.gen(function* () {
          const fixture = yield* ParityFixture
          const agentEnv = { VIBEST_SESSION_ID: "ses_parity123" }
          const nativeEnv = envFor(fixture, undefined, true)

          yield* assertParityCases([
            ["agent", "get", "general"],
            ["agent", "get", "custom"],
            ["agent", "get", "broken"],
            ["agent", "get", "nonexistent"],
            ["agent", "get", "general", "--machine", "unknown"],
            ["harness", "models"],
            ["harness", "models", "claude"],
            ["harness", "models", "--harness", "claude"],
            ["harness", "models", "nonexistent"],
            ["harness", "models", "claude", "--provider", "nonexistent"],
            ["harness", "usage"],
            ["run", "hello"],
            { args: ["run", "   "], env: agentEnv, label: "run empty prompt" },
            { args: ["run", "-"], env: agentEnv, stdin: "  \n", label: "run empty stdin" },
            { args: ["run", "--file", ".", "hello"], env: agentEnv, label: "run dir attachment" },
            { args: ["run", "claude"], env: agentEnv, label: "run harness without prompt" },
            { args: ["run", "claude", "hello"], env: agentEnv, label: "run unknown session caller" },
            { args: ["run", "hello"], env: { ...agentEnv, VIBEST_HOME: fixture.stoppedHome }, label: "run stopped" },
            { args: ["event", "ls", "--follow"], env: agentEnv, label: "event ls --follow forbidden" },
            ["event", "ls", "--follow", "--session", "ses_missing"],
          ])

          const followOut = yield* Effect.promise(
            () =>
              new Promise<{
                readonly lines: ReadonlyArray<string>
                readonly code: number | null
                readonly stderr: string
              }>((resolve, reject) => {
                const child = childProcess.spawn(RUST_BIN, ["event", "ls", "--follow"], {
                  cwd: fixture.repo,
                  env: nativeEnv,
                  stdio: ["ignore", "pipe", "pipe"],
                })

                const lines: Array<string> = []
                const stderrChunks: Array<Buffer> = []
                let buffer = ""
                let triggered = false
                let signaled = false

                child.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk))
                child.on("error", reject)
                child.on("close", (code) => {
                  resolve({ lines, code, stderr: Buffer.concat(stderrChunks).toString("utf8") })
                })
                child.stdout?.on("data", (chunk: Buffer) => {
                  buffer += chunk.toString("utf8")
                  let nl = buffer.indexOf("\n")

                  while (nl !== -1) {
                    const line = buffer.slice(0, nl)
                    buffer = buffer.slice(nl + 1)

                    if (line.length > 0) lines.push(line)

                    if (!triggered && lines.length >= 1) {
                      triggered = true
                      runSyncChecked(RUST_BIN, ["task", "create", "Follow live event"], fixture.repo, nativeEnv)
                    }

                    if (!signaled && line.includes("Follow live event")) {
                      signaled = true
                      child.kill("SIGINT")
                    }

                    nl = buffer.indexOf("\n")
                  }
                })
              }),
          )

          assert.strictEqual(followOut.code, 130, `follow stderr: ${followOut.stderr}`)
          assert.strictEqual(followOut.stderr, "")
          assert.isTrue(followOut.lines.some((line) => line.includes("Follow live event")))
        }),
      TIMEOUT,
    )

    it.effect(
      "auto-starts vibestd natively in Rust via ensure_daemon when stopped",
      () =>
        Effect.gen(function* () {
          const fixture = yield* ParityFixture
          const autoHome = path.join(fixture.root, "h-autostart")
          fs.mkdirSync(autoHome, { recursive: true, mode: 0o700 })
          const autoEnv = { ...fixture.baseEnv, VIBEST_HOME: autoHome }
          const pidFile = path.join(autoHome, "vibestd.pid")

          yield* Effect.ensuring(
            Effect.gen(function* () {
              const lsOut = yield* runBinary(RUST_BIN, ["harness", "usage"], {
                cwd: fixture.repo,
                env: autoEnv,
              })

              assert.strictEqual(lsOut.code, 0, `autostart stderr: ${lsOut.stderr}`)
              assert.strictEqual(lsOut.stderr, "")
              assert.isTrue(Array.isArray(JSON.parse(lsOut.stdout)))

              const statusOut = yield* runBinary(RUST_BIN, ["status"], {
                cwd: fixture.repo,
                env: { ...autoEnv, VIBEST_CLI_EXEC: FORBIDDEN_FALLBACK },
              })

              assert.strictEqual(statusOut.code, 0, statusOut.stderr)
              assert.strictEqual(
                (JSON.parse(statusOut.stdout) as { readonly daemon: { readonly status: string } }).daemon.status,
                "running",
              )
            }),
            Effect.sync(() => {
              if (!fs.existsSync(pidFile)) return
              const parsed = JSON.parse(fs.readFileSync(pidFile, "utf8")) as { readonly pid?: number }

              if (parsed.pid !== undefined) {
                try {
                  process.kill(parsed.pid, "SIGTERM")
                } catch {}
              }
            }),
          )
        }),
      TIMEOUT,
    )

    it.effect(
      "matches byte-for-byte on intentional Bun fallback edge cases",
      () =>
        assertParityCases(
          [
            { args: ["attention", "reply", "att_missing", "-"], stdin: "hello\n", label: "attention reply stdin" },
            ["send", "", "hi"],
            ["result", "--machine", "", "ses_1"],
          ],
          false,
        ),
      TIMEOUT,
    )
  },
)
