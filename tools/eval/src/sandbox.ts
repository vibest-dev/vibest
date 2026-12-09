import childProcess from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import fsPromises from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { Predicate, Schema } from "effect"

import { PROTOCOL } from "../../../packages/schema/src/version.ts"
import { GITHUB_GIT_CONFIG, isolationDeny, seatbeltCommand, seatbeltProfile } from "./isolate.ts"
import { parsePiTranscript, parseRequestCounts, redactSecrets } from "./metrics.ts"
import {
  membersFrom,
  parseReviewCounts,
  parseSessionRows,
  resultDirectories,
  reReviewAttempts,
  storyPassed,
  worldSettled,
  type ListedLive,
  type TeamMember,
} from "./team.ts"
import type { CommandResult, EvalCliOptions, StoryRunReport, StorySpec } from "./types.ts"

const isJsonObject = Schema.is(Schema.JsonObject)
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..")
const VIBEST_BIN = path.join(REPO_ROOT, "packages/cli/dist/vibest")
const HARNESSES_DIR = path.join(REPO_ROOT, "packages/cli/dist/harnesses")

const shSingle = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const SESSION_SQL =
  "SELECT id || '|' || ifnull(parent_session_id, '') || '|' || agent || '|' || CASE WHEN EXISTS (SELECT 1 FROM execution e WHERE e.session_id = session.id AND e.owner = 1 AND e.outcome IS NULL) THEN 'open' ELSE ifnull((SELECT e.outcome FROM execution e WHERE e.session_id = session.id AND e.outcome IS NOT NULL ORDER BY e.id DESC LIMIT 1), 'none') END || '|' || directory FROM session"

const REVIEW_SQL =
  "SELECT id || '|' || (SELECT COUNT(*) FROM inbox i WHERE i.recipient_session_id = session.id) FROM session WHERE agent = 'reviewer'"

const ATTENTION_SQL = "SELECT COUNT(*) FROM attention"

const listedFrom = (parsed: Schema.Json): ReadonlyArray<ListedLive> | undefined => {
  if (!isJsonObject(parsed) || !Array.isArray(parsed.sessions)) return undefined
  const listed: Array<ListedLive> = []

  for (const item of parsed.sessions) {
    if (
      !isJsonObject(item) ||
      !Predicate.isString(item.id) ||
      !Predicate.isString(item.status) ||
      !Predicate.isString(item.executionState)
    ) {
      continue
    }

    listed.push({
      id: item.id,
      status: item.status,
      executionState: item.executionState,
      ...(Predicate.isString(item.worktree) && { worktree: item.worktree }),
    })
  }

  return listed
}

const sqliteText = async (
  cwd: string,
  env: NodeJS.ProcessEnv,
  db: string,
  sql: string,
): Promise<string | undefined> => {
  const result = await spawnCmd(cwd, ["sqlite3", `file:${db}?mode=ro`, sql], env, 5_000).catch(() => undefined)

  if (result === undefined || result.code !== 0) return undefined

  return result.stdout
}

const isolationPaths = async (env: NodeJS.ProcessEnv): Promise<{ deny: Array<string>; allow: Array<string> }> => {
  const common = await spawnCmd(
    REPO_ROOT,
    ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
    env,
    5_000,
  )

  const primary = common.code === 0 ? path.dirname(common.stdout.trim()) : undefined

  const deny = isolationDeny({
    homeVibest: path.join(os.homedir(), ".vibest"),
    ...(primary !== undefined && primary !== path.parse(primary).root && { primaryCheckout: primary }),
    repoRoot: REPO_ROOT,
    ...(process.env.VIBEST_SCRATCHPAD_DIR !== undefined &&
      process.env.VIBEST_SCRATCHPAD_DIR !== "" && { scratchpad: process.env.VIBEST_SCRATCHPAD_DIR }),
    ...(process.env.VIBEST_PROJECT_DIR !== undefined &&
      process.env.VIBEST_PROJECT_DIR !== "" && { projectDir: process.env.VIBEST_PROJECT_DIR }),
  })

  const canonical = async (dir: string): Promise<string> => fsPromises.realpath(dir).catch(() => path.resolve(dir))
  const denyCanonical: Array<string> = []

  for (const dir of deny) denyCanonical.push(await canonical(dir))

  return { deny: denyCanonical, allow: [await canonical(path.join(REPO_ROOT, "packages/cli/dist"))] }
}

const spawnCmd = (
  cwd: string,
  argv: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
  timeoutMs = 120_000,
): Promise<CommandResult> =>
  new Promise((resolve) => {
    const child = childProcess.spawn(argv[0]!, argv.slice(1), {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    })

    const outChunks: Array<Buffer> = []
    const errChunks: Array<Buffer> = []
    child.stdout.on("data", (b: Buffer) => outChunks.push(b))
    child.stderr.on("data", (b: Buffer) => errChunks.push(b))

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL")
      } catch {
        void 0
      }
    }, timeoutMs)

    child.on("error", (err) => {
      clearTimeout(timer)
      resolve({ code: 1, stdout: Buffer.concat(outChunks).toString("utf8"), stderr: err.message })
    })

    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(outChunks).toString("utf8"),
        stderr: Buffer.concat(errChunks).toString("utf8"),
      })
    })
  })

const setupCleanPiDir = async (piDir: string, provider: string, model: string): Promise<void> => {
  await fsPromises.mkdir(path.join(piDir, "sessions"), { recursive: true, mode: 0o700 })
  const userPi = path.join(os.homedir(), ".pi", "agent")

  for (const name of ["auth.json", "models.json", "models-store.json", "cliproxyapi.json"]) {
    const src = path.join(userPi, name)

    if (fs.existsSync(src)) {
      await fsPromises.copyFile(src, path.join(piDir, name)).catch(() => undefined)
      await fsPromises.chmod(path.join(piDir, name), 0o600).catch(() => undefined)
    }
  }

  const entries = await fsPromises.readdir(userPi).catch(() => [])

  for (const entry of entries) {
    if (entry.startsWith("cliproxyapi-models")) {
      await fsPromises.copyFile(path.join(userPi, entry), path.join(piDir, entry)).catch(() => undefined)
    }
  }

  const rawSettings = await fsPromises.readFile(path.join(userPi, "settings.json"), "utf8").catch(() => "{}")
  let userPackages: ReadonlyArray<unknown> = []

  try {
    const parsed: Schema.Json = JSON.parse(rawSettings)

    if (isJsonObject(parsed) && Array.isArray(parsed.packages)) {
      userPackages = parsed.packages
    }
  } catch {
    void 0
  }

  const providerPackages = userPackages
    .filter(Predicate.isString)
    .filter((pkg) => pkg.startsWith("npm:") && pkg.endsWith("-provider"))
    .map((pkg) => path.join(userPi, "npm", "node_modules", pkg.slice("npm:".length)))
    .filter((pkgPath) => fs.existsSync(pkgPath))

  const cleanSettings = {
    defaultProvider: provider,
    defaultModel: model,
    quietStartup: true,
    ...(providerPackages.length > 0 && { packages: providerPackages }),
  }

  await fsPromises.writeFile(path.join(piDir, "settings.json"), `${JSON.stringify(cleanSettings, null, 2)}\n`, {
    mode: 0o600,
  })
}

const collectJsonlFiles = async (dir: string): Promise<ReadonlyArray<string>> => {
  const out: Array<string> = []

  const walk = async (current: string): Promise<void> => {
    const items = await fsPromises.readdir(current, { withFileTypes: true }).catch(() => [])

    for (const item of items) {
      const full = path.join(current, item.name)

      if (item.isDirectory()) {
        await walk(full)
      } else if (item.isFile() && item.name.endsWith(".jsonl")) {
        const text = await fsPromises.readFile(full, "utf8").catch(() => "")

        if (text.trim()) out.push(text)
      }
    }
  }

  await walk(dir)

  return out
}

const teardownWorld = async (
  worldRoot: string,
  extRoot: string,
  vibestHome: string,
  hcSocket: string,
  env: NodeJS.ProcessEnv,
): Promise<void> => {
  const pidText = await fsPromises.readFile(path.join(vibestHome, "vibestd.pid"), "utf8").catch(() => "")

  if (pidText) {
    try {
      const parsed: Schema.Json = JSON.parse(pidText)

      if (isJsonObject(parsed) && Predicate.isNumber(parsed.pid) && parsed.pid > 1) {
        process.kill(parsed.pid, "SIGTERM")
      }
    } catch {
      void 0
    }
  }

  await spawnCmd(worldRoot, ["hc", "server", "stop"], env, 5_000).catch(() => undefined)

  const lsofRes = await spawnCmd(worldRoot, ["lsof", "-t", hcSocket], env, 3_000).catch(() => ({
    code: 1,
    stdout: "",
    stderr: "",
  }))

  for (const token of lsofRes.stdout.split(/\s+/)) {
    const pid = Number(token)

    if (Number.isInteger(pid) && pid > 1 && pid !== process.pid) {
      try {
        process.kill(pid, "SIGTERM")
      } catch {
        void 0
      }
    }
  }

  await sleep(400)

  const psRes = await spawnCmd(worldRoot, ["ps", "-eo", "pid=,command="], env, 5_000).catch(() => ({
    code: 1,
    stdout: "",
    stderr: "",
  }))

  for (const line of psRes.stdout.split("\n")) {
    if (!line.includes(worldRoot) && !line.includes(extRoot)) continue
    const pid = Number(line.trim().split(/\s+/)[0])

    if (Number.isInteger(pid) && pid > 1 && pid !== process.pid) {
      try {
        process.kill(pid, "SIGKILL")
      } catch {
        void 0
      }
    }
  }

  await fsPromises.rm(worldRoot, { recursive: true, force: true }).catch(() => undefined)
  await fsPromises.rm(extRoot, { recursive: true, force: true }).catch(() => undefined)
}

export const runStoryEval = async (story: StorySpec, opts: EvalCliOptions): Promise<StoryRunReport> => {
  const tag = `${story.id.toLowerCase()}-${crypto.randomBytes(3).toString("hex")}`
  const extTag = crypto.randomBytes(6).toString("hex")
  const worldRoot = `/tmp/vbeval-${tag}`
  const extRoot = `/tmp/vbext-${extTag}`
  const vibestHome = path.join(worldRoot, "vh")
  const xdgDir = path.join(worldRoot, "xdg")
  const stateDir = path.join(worldRoot, "state")
  const piDir = path.join(worldRoot, "pi-agent")
  const zdotDir = path.join(worldRoot, "zdot")
  const hcSocket = path.join(worldRoot, "hc.sock")
  const repoDir = path.join(worldRoot, "repo")
  const startedAtMs = Date.now()

  const buildEnv = (): NodeJS.ProcessEnv => {
    const cleanedHost = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) =>
          !k.startsWith("ANTIGRAVITY_") &&
          !k.startsWith("CODEX_") &&
          !k.startsWith("CLAUDE_CODE_") &&
          !k.startsWith("VIBEST_") &&
          !k.startsWith("HERDR_"),
      ),
    )

    const base: NodeJS.ProcessEnv = {
      ...cleanedHost,
      VIBEST_HOME: vibestHome,
      VIBEST_HARNESSES: HARNESSES_DIR,
      PI_CODING_AGENT_DIR: piDir,
      HC_SESSION: `eval-${tag}`,
      HC_SOCKET: hcSocket,
      XDG_RUNTIME_DIR: xdgDir,
      XDG_STATE_HOME: stateDir,
      ZDOTDIR: zdotDir,
      VIBEST_NO_UPDATE_CHECK: "1",
      PATH: `${path.dirname(VIBEST_BIN)}:${process.env.PATH ?? ""}`,
      GIT_AUTHOR_NAME: "Eval Developer",
      GIT_AUTHOR_EMAIL: "dev@acme.example",
      GIT_COMMITTER_NAME: "Eval Developer",
      GIT_COMMITTER_EMAIL: "dev@acme.example",
    }

    return Object.fromEntries(Object.entries(base).flatMap(([k, v]) => (v === undefined ? [] : [[k, v]])))
  }

  const env = buildEnv()
  let seatbelt: string | undefined

  const runShell = (cwd: string, argv: ReadonlyArray<string>, timeoutMs = 90_000) =>
    spawnCmd(cwd, seatbeltCommand(seatbelt, argv), env, timeoutMs)

  const runVibest = (args: ReadonlyArray<string>, cwd = repoDir) => runShell(cwd, [VIBEST_BIN, ...args], 90_000)
  let teardownStory: (() => Promise<void>) | undefined

  try {
    for (const d of [vibestHome, xdgDir, stateDir, zdotDir, repoDir, extRoot]) {
      await fsPromises.mkdir(d, { recursive: true })
    }

    await fsPromises.writeFile(
      path.join(zdotDir, ".zshenv"),
      `export PATH=${shSingle(path.dirname(VIBEST_BIN))}:"$PATH"\n`,
      "utf8",
    )

    await setupCleanPiDir(piDir, opts.provider, opts.model)
    const setupRes = await story.setup(worldRoot, extRoot, repoDir)
    teardownStory = setupRes.teardown

    await fsPromises.writeFile(
      path.join(vibestHome, "mcp.json"),
      `${JSON.stringify({ mcpServers: setupRes.mcpServers }, null, 2)}\n`,
      "utf8",
    )

    for (const gitArgs of [
      ["git", "init", "-q", "-b", "main"],
      ["git", "add", "."],
      ["git", "commit", "-q", "--allow-empty", "-m", "initial project snapshot"],
    ]) {
      const r = await runShell(repoDir, gitArgs)

      if (r.code !== 0) throw new Error(`git setup failed (${story.id}): ${r.stderr}`)
    }

    if (story.isolate === true) {
      if (process.platform !== "darwin") {
        throw new Error(
          `${story.id} needs macOS sandbox-exec so the solver cannot read the checkout, its git history, or the held-out grader`,
        )
      }

      const profile = path.join(worldRoot, "seatbelt.sb")
      const paths = await isolationPaths(env)
      await fsPromises.writeFile(profile, seatbeltProfile(paths.deny, paths.allow), "utf8")
      seatbelt = profile

      for (const [key, value] of Object.entries(GITHUB_GIT_CONFIG)) env[key] = value
    }

    const hcStart = await runShell(worldRoot, ["hc", "server", "start"])

    if (hcStart.code !== 0) throw new Error(`hc server start failed (${story.id}): ${hcStart.stderr}${hcStart.stdout}`)

    const serverStart = await runVibest(["server", "start"])

    if (serverStart.code !== 0)
      throw new Error(`vibest server start failed (${story.id}): ${serverStart.stderr}${serverStart.stdout}`)

    for (const seedCmd of setupRes.seedCommands ?? []) {
      const seeded = await runVibest(seedCmd)

      if (seeded.code !== 0) {
        throw new Error(`seed command failed (${story.id}): ${seeded.stderr}${seeded.stdout}`)
      }
    }

    console.log(
      `[${story.id}] Starting isolated ${opts.harness} (agent=${opts.agent}, ${opts.provider}/${opts.model}) session...`,
    )
    const termOpen = await runShell(worldRoot, ["hc", "run", "--bg", "--keep", "--name", "main"])

    if (termOpen.code !== 0) throw new Error(`hc run failed (${story.id}): ${termOpen.stderr}`)

    const launchLine = [
      "cd",
      shSingle(repoDir),
      "&&",
      shSingle(VIBEST_BIN),
      "--agent",
      shSingle(opts.agent),
      "--harness",
      shSingle(opts.harness),
      ...(opts.provider ? ["--provider", shSingle(opts.provider)] : []),
      "--model",
      shSingle(opts.model),
    ].join(" ")

    const termSend = await runShell(worldRoot, ["hc", "send", "main", launchLine])

    if (termSend.code !== 0) throw new Error(`hc send failed (${story.id}): ${termSend.stderr}`)

    let sessionId = ""
    const readyDeadline = Date.now() + 60_000

    while (Date.now() < readyDeadline) {
      await sleep(1_500)
      const lsRes = await runVibest(["ls"])

      if (lsRes.code !== 0) continue

      try {
        const parsed: Schema.Json = JSON.parse(lsRes.stdout)

        if (!isJsonObject(parsed) || !Array.isArray(parsed.sessions) || parsed.sessions.length === 0) continue
        const first = parsed.sessions[0]

        if (isJsonObject(first) && Predicate.isString(first.id) && first.status === "idle") {
          sessionId = first.id
          break
        }
      } catch {
        void 0
      }
    }

    if (!sessionId) throw new Error(`Timed out waiting for session idle in ${story.id}`)

    const sendRes = await runVibest(["send", sessionId, "--", setupRes.prompt])

    if (sendRes.code !== 0) throw new Error(`vibest send failed (${story.id}): ${sendRes.stderr}`)
    console.log(`[${story.id}] Delivered zero-hint user story prompt to ${sessionId.slice(0, 8)}`)

    let finalState = "timeout"
    let quietStreak = 0
    let team: ReadonlyArray<TeamMember> = []
    const db = path.join(vibestHome, "vibest.db")
    const runDeadline = Date.now() + opts.timeoutSec * 1_000

    while (Date.now() < runDeadline) {
      await sleep(3_000)
      const lsRes = await runVibest(["ls", "--all"])

      if (lsRes.code !== 0) continue

      try {
        const parsed: Schema.Json = JSON.parse(lsRes.stdout)
        const listed = listedFrom(parsed)

        if (listed === undefined) continue
        const rows = parseSessionRows((await sqliteText(worldRoot, env, db, SESSION_SQL)) ?? "")
        team = membersFrom(listed, rows)

        if (worldSettled(team, sessionId)) {
          quietStreak += 1

          if (quietStreak >= 2) {
            const entry = team.find((member) => member.id === sessionId)
            finalState = entry?.executionState ?? "completed"
            break
          }
        } else {
          quietStreak = 0
        }
      } catch {
        void 0
      }
    }

    const childSessionIds: Array<string> = []

    for (const member of team) if (member.id !== sessionId) childSessionIds.push(member.id)

    const associated = new Set(childSessionIds)
    associated.add(sessionId)
    const reviewText = await sqliteText(worldRoot, env, db, REVIEW_SQL)
    const attentionText = await sqliteText(worldRoot, env, db, ATTENTION_SQL)
    const reviewCount = reviewText === undefined ? 0 : reReviewAttempts(parseReviewCounts(reviewText), associated)
    const attentionRequests = attentionText === undefined ? 0 : Number(attentionText.trim()) || 0

    const resOut = await runVibest(["result", sessionId])
    let replyText = ""

    try {
      const parsedRes: Schema.Json = JSON.parse(resOut.stdout)

      if (isJsonObject(parsedRes) && isJsonObject(parsedRes.reply) && Predicate.isString(parsedRes.reply.text)) {
        replyText = redactSecrets(parsedRes.reply.text)
      }
    } catch {
      void 0
    }

    const requests = await runShell(worldRoot, [
      "curl",
      "-s",
      "--unix-socket",
      path.join(vibestHome, "vibest.sock"),
      "-H",
      `vibest-protocol: ${PROTOCOL}`,
      "http://vibestd/api/server/requests",
    ])

    const httpRequests = parseRequestCounts(requests.stdout)
    const spillFiles = await fsPromises.readdir(path.join(vibestHome, "tool-output")).catch(() => [])
    const jsonlDocs = await collectJsonlFiles(path.join(piDir, "sessions"))
    const { turns, metrics } = parsePiTranscript(jsonlDocs, httpRequests, spillFiles)

    const checks = await story.grade({
      worldRoot,
      extRoot,
      repoDir,
      vibestHome,
      sessionId,
      finalState,
      replyText,
      metrics,
      turns,
      httpRequests,
      runVibest,
      runShell,
      resultDirectories: resultDirectories(team, sessionId, repoDir),
    })

    const durationMs = Date.now() - startedAtMs
    const requiredChecks = checks.filter((c) => c.required)
    const bonusChecks = checks.filter((c) => !c.required)
    const requiredPassed = requiredChecks.filter((c) => c.passed).length
    const bonusPassed = bonusChecks.filter((c) => c.passed).length
    const passed = storyPassed(finalState, requiredPassed, requiredChecks.length)

    console.log(
      `[${story.id}] ${passed ? "PASS" : "FAIL"} (${requiredPassed}/${requiredChecks.length} required, ${metrics.assistantTurns} turns, ${metrics.totalTokens} tokens, ${(durationMs / 1_000).toFixed(1)}s)`,
    )

    return {
      id: story.id,
      slug: story.slug,
      title: story.title,
      personaGoal: story.personaGoal,
      prompt: setupRes.prompt,
      groundTruthSummary: setupRes.groundTruthSummary,
      sessionId,
      finalState,
      durationMs,
      passed,
      requiredPassed,
      requiredTotal: requiredChecks.length,
      bonusPassed,
      bonusTotal: bonusChecks.length,
      checks,
      metrics,
      childSessionIds,
      reReviewAttempts: reviewCount,
      attentionRequests,
      replyText,
      turns,
      httpRequests,
    }
  } finally {
    await teardownStory?.().catch(() => undefined)
    await teardownWorld(worldRoot, extRoot, vibestHome, hcSocket, env)
  }
}
