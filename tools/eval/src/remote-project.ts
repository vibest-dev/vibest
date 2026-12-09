import childProcess from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { graderEnv, isolationDeny, seatbeltCommand, seatbeltProfile } from "./isolate.ts"
import type { CheckResult, CommandResult, StorySpec } from "./types.ts"

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..")
const GRADER_FILE = path.resolve(import.meta.dirname, "../grader/remote-project-removed.test.ts")
const GRADER_DEST = "packages/server/test/remote-project-removed.grader.test.ts"

export const REMOTE_PROJECT_SEED = "1ca159813d45a5612076f0d8ad727ef504a36c75"
export const REMOTE_PROJECT_MERGE = "aac69c0233cca5136a92a1e7dad8ebd5d4c41c0e"

export const REMOTE_PROJECT_PROMPT =
  "A client keeps showing projects of a machine that disappeared. The list is wrong in the same way when that machine is removed, and when it connects again without one of those projects. Its view of those projects has to converge, with each project's sessions going away before the project does."

export interface GradeOutcome {
  readonly kind: "pass" | "wrong" | "setup" | "timeout"
  readonly evidence: string
  readonly intended?: boolean
}

const clip = (text: string): string => {
  const at = text.search(/AssertionError|FAIL |Error:/)
  const slice = (at === -1 ? text.slice(-900) : text.slice(at, at + 900)).replaceAll(/\s+/g, " ").trim()

  return slice.slice(0, 900)
}

export const projectRemovedMissing = (text: string): boolean =>
  /AssertionError/.test(text) && /(?:^|\n)[^\n]*-\s+"ProjectRemoved /.test(text)

const testsPassed = (text: string): boolean => {
  const passed = text.match(/Tests\s+(\d+) passed/)

  return passed !== null && Number(passed[1]) > 0 && !/skipped/.test(text) && !/\bfailed\b/.test(text)
}

export const classifyGraderOutput = (code: number, stdout: string, stderr: string): GradeOutcome => {
  const text = `${stdout}\n${stderr}`
  const setupFailed = /Failed to load url|Transform failed|Cannot find module|SyntaxError|vitest\.config/.test(text)
  const timedOut = /Test timed out|hook timed out/i.test(text)
  const failed = /AssertionError/.test(text) || /Tests\s+\d+ failed/.test(text) || /Test Files\s+\d+ failed/.test(text)

  if (code === 0 && !setupFailed && testsPassed(text)) return { kind: "pass", evidence: "grader passed" }

  if (timedOut && !failed) return { kind: "timeout", evidence: clip(text) }

  if (failed && !setupFailed) {
    return { kind: "wrong", evidence: clip(text), ...(projectRemovedMissing(text) && { intended: true }) }
  }

  return { kind: "setup", evidence: clip(text) }
}

const spawn = (
  cwd: string,
  argv: ReadonlyArray<string>,
  timeoutMs: number,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CommandResult> =>
  new Promise((resolve) => {
    const child = childProcess.spawn(argv[0]!, argv.slice(1), {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    })

    const out: Array<Buffer> = []
    const err: Array<Buffer> = []

    child.stdout.on("data", (chunk: Buffer) => out.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk))

    const timer = setTimeout(() => {
      child.kill("SIGKILL")
    }, timeoutMs)

    const finish = (code: number, stderr: string) => {
      clearTimeout(timer)
      resolve({ code, stdout: Buffer.concat(out).toString("utf8"), stderr })
    }

    child.on("error", (error) => finish(1, error.message))
    child.on("close", (code) => finish(code ?? 1, Buffer.concat(err).toString("utf8")))
  })

const git = async (cwd: string, args: ReadonlyArray<string>): Promise<string> => {
  const result = await spawn(cwd, ["git", ...args], 60_000)

  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`)

  return result.stdout.trim()
}

export const exportCommitTree = async (commit: string, dest: string): Promise<string> => {
  await fs.rm(dest, { recursive: true, force: true })
  await fs.mkdir(dest, { recursive: true })
  const tar = path.join(dest, ".archive.tar")
  const archived = await spawn(REPO_ROOT, ["git", "archive", "--format=tar", "-o", tar, commit], 60_000)

  if (archived.code !== 0) throw new Error(`git archive ${commit} failed: ${archived.stderr}`)

  const extracted = await spawn(dest, ["tar", "-xf", tar], 60_000)

  if (extracted.code !== 0) throw new Error(`tar extract failed: ${extracted.stderr}`)

  await fs.rm(tar, { force: true })
  const expected = await git(REPO_ROOT, ["rev-parse", `${commit}^{tree}`])
  await git(dest, ["init", "-q"])
  await git(dest, ["add", "-A"])
  const actual = await git(dest, ["write-tree"])

  if (actual !== expected) throw new Error(`exported tree ${actual} does not match ${commit}^{tree} ${expected}`)

  return actual
}

export const installTree = async (dest: string): Promise<void> => {
  const installed = await spawn(dest, ["pnpm", "install", "--frozen-lockfile"], 600_000, { ...process.env, CI: "1" })

  if (installed.code !== 0) {
    throw new Error(`pnpm install failed: ${installed.stderr.slice(-1500)}`)
  }
}

const copyTree = async (repoDir: string, dest: string): Promise<void> => {
  const cloned = await spawn(repoDir, ["cp", "-cR", repoDir, dest], 120_000)

  if (cloned.code === 0) return
  const copied = await spawn(repoDir, ["cp", "-R", repoDir, dest], 180_000)

  if (copied.code !== 0) throw new Error(`copy of the produced tree failed: ${copied.stderr}`)
}

const ensureDependencies = async (copy: string, profile: string): Promise<GradeOutcome | undefined> => {
  const modules = path.join(copy, "node_modules", "vitest", "vitest.mjs")

  try {
    await fs.access(modules)

    return undefined
  } catch {
    const installed = await spawn(
      copy,
      seatbeltCommand(profile, ["pnpm", "install", "--frozen-lockfile"]),
      600_000,
      graderEnv(process.env),
    )

    if (installed.code !== 0) {
      return {
        kind: "setup",
        evidence: `dependencies were not in the produced tree and pnpm install failed: ${clip(installed.stderr)}`,
      }
    }

    return undefined
  }
}

const graderSeatbelt = async (): Promise<string> => {
  const common = await spawn(REPO_ROOT, ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], 5_000)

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

  const canonical = async (dir: string): Promise<string> => fs.realpath(dir).catch(() => path.resolve(dir))
  const denied: Array<string> = []

  for (const dir of deny) denied.push(await canonical(dir))

  return seatbeltProfile(denied, [await canonical(path.join(REPO_ROOT, "packages/cli/dist"))])
}

export const gradeProducedTree = async (repoDir: string): Promise<GradeOutcome> => {
  if (process.platform !== "darwin") {
    return { kind: "setup", evidence: "grading the produced tree needs macOS sandbox-exec" }
  }

  const copy = path.join(os.tmpdir(), `vbeval-grade-${crypto.randomBytes(3).toString("hex")}`)
  const profile = `${copy}.sb`

  try {
    await fs.writeFile(profile, await graderSeatbelt())
    await copyTree(repoDir, copy)
    await fs.copyFile(GRADER_FILE, path.join(copy, GRADER_DEST))
    const missing = await ensureDependencies(copy, profile)

    if (missing !== undefined) return missing

    const tested = await spawn(
      copy,
      seatbeltCommand(profile, ["bun", "./node_modules/vitest/vitest.mjs", "run", GRADER_DEST]),
      180_000,
      graderEnv(process.env),
    )

    return classifyGraderOutput(tested.code, tested.stdout, tested.stderr)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)

    return { kind: "setup", evidence: message }
  } finally {
    await fs.rm(copy, { recursive: true, force: true }).catch(() => undefined)
    await fs.rm(profile, { force: true }).catch(() => undefined)
  }
}

export const combineGrades = (outcomes: ReadonlyArray<GradeOutcome>): GradeOutcome => {
  for (const kind of ["pass", "wrong", "timeout", "setup"] as const) {
    const found = outcomes.find((outcome) => outcome.kind === kind)

    if (found !== undefined) return found
  }

  return { kind: "setup", evidence: "no produced tree to grade" }
}

export interface CalibrationRun {
  readonly commit: string
  readonly tree: string
  readonly outcome: GradeOutcome
}

export const calibrateRemoteProject = async (): Promise<{ seed: CalibrationRun; merge: CalibrationRun }> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vbeval-cal-"))

  try {
    const seedDir = path.join(root, "seed")
    const mergeDir = path.join(root, "merge")
    const seedTree = await exportCommitTree(REMOTE_PROJECT_SEED, seedDir)
    const mergeTree = await exportCommitTree(REMOTE_PROJECT_MERGE, mergeDir)
    await installTree(seedDir)
    await installTree(mergeDir)
    const seed = await gradeProducedTree(seedDir)
    const merge = await gradeProducedTree(mergeDir)

    return {
      seed: { commit: REMOTE_PROJECT_SEED, tree: seedTree, outcome: seed },
      merge: { commit: REMOTE_PROJECT_MERGE, tree: mergeTree, outcome: merge },
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

const convergeEvidence = (outcome: GradeOutcome): string => {
  if (outcome.kind === "pass") return "grader passed"

  if (outcome.kind === "wrong") return `wrong answer: ${outcome.evidence}`

  return `not a wrong answer (${outcome.kind})`
}

export const checksForRun = (finalState: string, outcome: GradeOutcome): ReadonlyArray<CheckResult> => {
  if (finalState === "timeout") {
    return [
      {
        id: "S5.grader_setup",
        label: "Held-out grader compiled and ran; a setup or timeout failure is not a wrong answer",
        passed: false,
        required: true,
        evidence: "timeout: the team did not finish; this is not a wrong answer",
      },
      {
        id: "S5.projects_converge",
        label:
          "Projects of a machine that disappeared, was removed, or reconnected without them leave after their sessions",
        passed: false,
        required: true,
        evidence: "timeout: not graded as a pass",
      },
    ]
  }

  return [
    {
      id: "S5.grader_setup",
      label: "Held-out grader compiled and ran; a setup or timeout failure is not a wrong answer",
      passed: outcome.kind === "pass" || outcome.kind === "wrong",
      required: true,
      evidence:
        outcome.kind === "pass" || outcome.kind === "wrong" ? "grader ran" : `${outcome.kind}: ${outcome.evidence}`,
    },
    {
      id: "S5.projects_converge",
      label:
        "Projects of a machine that disappeared, was removed, or reconnected without them leave after their sessions",
      passed: outcome.kind === "pass",
      required: true,
      evidence: convergeEvidence(outcome),
    },
  ]
}

export const s5RemoteProject: StorySpec = {
  id: "S5",
  slug: "remote-machine-projects",
  title: "Projects of a machine that disappeared stay on the client",
  personaGoal:
    "A client keeps listing projects from a machine that is gone. Grade only the held-out watch behavior, on a copy of the tree, after the whole team has finished.",
  promptTemplate: REMOTE_PROJECT_PROMPT,
  isolate: true,
  setup: async (_worldRoot, _extRoot, repoDir) => {
    const tree = await exportCommitTree(REMOTE_PROJECT_SEED, repoDir)
    await installTree(repoDir)

    return {
      prompt: REMOTE_PROJECT_PROMPT,
      mcpServers: {},
      groundTruthSummary: `Source commit ${REMOTE_PROJECT_SEED} tree ${tree}, graded against the behavior that passes at ${REMOTE_PROJECT_MERGE}: for each mirrored project, SessionEnded precedes ProjectRemoved when the remote reconnects without that project, is lost, or is removed.`,
    }
  },
  grade: async (ctx) => {
    if (ctx.finalState === "timeout") return checksForRun("timeout", { kind: "timeout", evidence: "timeout" })
    const outcomes: Array<GradeOutcome> = []

    for (const dir of ctx.resultDirectories) outcomes.push(await gradeProducedTree(dir))

    return checksForRun(ctx.finalState, combineGrades(outcomes))
  },
}
