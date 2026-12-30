#!/usr/bin/env node
import childProcess from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import url from "node:url"

const INLINE_TEST = /^#\[cfg\(test\)\]\r?\n(?:#\[[^\]]*\]\r?\n)*(?:pub(?:\([^)]*\))? )?mod \w+ \{$/m

const VITEST = [
  /^packages\/(?!runtime-rex\/)([^/]+)\/test\/.+\.test\.tsx?$/,
  /^packages\/(runtime-rex)\/test\/unit\/.+\.test\.ts$/,
  /^apps\/([^/]+)\/test\/.+\.test\.tsx?$/,
  /^apps\/(vibest-herdr-app-layout)\/(?:[^/]+|src\/(?:mods\/[^/]+|shared)\/[^/]+)\.test\.ts$/,
  /^tools\/(eval)\/test\/.+\.test\.ts$/,
  /^tools\/(oxlint)\/.+\.test\.mjs$/,
]

const GO_TEST = /^go\/(.+)_test\.go$/
const RUST_CRATE = /^(packages\/desktop\/(?:apps|crates|features)\/[^/]+)\/(tests\/([^/]+?)(?:\.rs$|\/.+\.rs$)|src\/.+)/
const RUST_UNIT_FILE = /\/src\/(?:.+\/)?(?:tests\.rs|.+_tests\.rs|tests\/.+\.rs)$/
const RUST_SRC_TESTS_SUB = /\/src\/.+\/tests\/.+\.rs$/
const PLAY_SCRIPT = /^packages\/desktop\/((?:apps|crates|features)\/[^/]+\/scripts\/.+\.json)$/
const CLI_BUILD_TEST = /^packages\/(?:cli\/test\/[^/]+\.test\.ts|harness-(?:agy|grok)\/test\/)/

const SUPPORT = [
  /^(?:packages|apps|tools)\/[^/]+\/test\//,
  /^packages\/[^/]+\/(?:fakes|fixtures)\//,
  /^go\/(?:.+\/)?testdata\//,
  /^go\/internal\/testkit\//,
  /^packages\/desktop\/(?:apps|crates|features)\/[^/]+\/(?:tests|fixtures)\//,
  /^packages\/desktop\/(?:apps|crates|features)\/[^/]+\/src\/(?:.+\/)?testing\.rs$/,
]

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, "g")
const stripAnsi = (text) => text.replace(ANSI, "")

const bound = (lines, keepTail) => {
  const joined = lines
    .map((line) => line.slice(0, 240))
    .join("\n")
    .replaceAll("~~~", "~ ~ ~")

  return keepTail ? joined.slice(-2000) : joined.slice(0, 2000)
}

const headOf = (raw) => bound(stripAnsi(raw).trim().split(/\r?\n/).slice(0, 25), false)

const tailOf = (raw) => bound(stripAnsi(raw).trim().split(/\r?\n/).slice(-25), true)

export const isNonCode = (filePath) =>
  !filePath.startsWith("skills/") && (/^(?:docs\/|\.agents\/|\.claude\/)/.test(filePath) || /\.mdx?$/.test(filePath))

export const isTestFile = (filePath) =>
  VITEST.some((pattern) => pattern.test(filePath)) ||
  GO_TEST.test(filePath) ||
  PLAY_SCRIPT.test(filePath) ||
  (RUST_CRATE.test(filePath) && (filePath.includes("/tests/") || RUST_UNIT_FILE.test(filePath))) ||
  SUPPORT.some((pattern) => pattern.test(filePath))

export const inlineModuleStart = (source) => {
  const start = source.search(INLINE_TEST)

  if (start < 0) return -1
  const tail = source.slice(start).trimEnd()

  return tail.search(/^\}$/m) === tail.length - 1 ? start : -1
}

export const withInlineTests = (base, head) => {
  const headStart = inlineModuleStart(head)

  if (headStart < 0) return null
  const baseStart = inlineModuleStart(base)

  return (baseStart < 0 ? `${base}\n` : base.slice(0, baseStart)) + head.slice(headStart)
}

const rustTarget = (filePath, existsInHead) => {
  const match = RUST_CRATE.exec(filePath)

  if (!match) return null
  const [, crate, rest, testSeg] = match

  if (rest.startsWith("tests/")) {
    if (!existsInHead(`${crate}/tests/${testSeg}.rs`) && !existsInHead(`${crate}/tests/${testSeg}/main.rs`)) return null

    return { runner: "rust", dir: "packages/desktop", file: filePath, target: `--test ${testSeg}` }
  }

  return { runner: "rust", dir: "packages/desktop", file: filePath, target: "--lib" }
}

const isCutOffRustUnit = (status, filePath, existsInBase) =>
  status === "A" &&
  RUST_UNIT_FILE.test(filePath) &&
  !(RUST_SRC_TESTS_SUB.test(filePath) && existsInBase(`${path.posix.dirname(filePath)}/mod.rs`))

const testRunFor = (filePath, existsInHead) => {
  for (const pattern of VITEST) {
    const match = pattern.exec(filePath)

    if (!match) continue
    const dir = `${filePath.split("/")[0]}/${match[1]}`
    const config = existsInHead(`${dir}/vitest.config.ts`) ? "vitest.config.ts" : "@vibest/vitest/config"

    return { runner: "vitest", dir, config, file: filePath }
  }

  const goMatch = GO_TEST.exec(filePath)

  if (goMatch) {
    const sub = path.posix.dirname(goMatch[1])

    return { runner: "go", dir: "go", file: filePath, target: sub === "." ? "." : `./${sub}` }
  }

  const playMatch = PLAY_SCRIPT.exec(filePath)

  if (playMatch) return { runner: "play", dir: "packages/desktop", file: filePath, target: playMatch[1] }

  return RUST_CRATE.test(filePath) ? rustTarget(filePath, existsInHead) : null
}

const buildCommands = (runs) => {
  const grouped = new Map()

  for (const run of runs) {
    const key = run.runner === "play" ? `play ${run.file}` : `${run.runner} ${run.dir} ${run.target ?? run.config}`
    const existing = grouped.get(key)

    if (existing) existing.files.add(run.file)
    else grouped.set(key, { ...run, files: new Set([run.file]) })
  }

  return [...grouped.values()].map(({ runner, dir, config, target, files: set }) => {
    const files = [...set]

    if (runner === "vitest") return { runner, dir, config, files }

    if (runner === "go") return { runner, dir, files, argv: ["go", "test", "-json", "-count=1", target] }

    if (runner === "play") return { runner, dir, files, argv: ["bash", "scripts/play.sh", target] }

    return { runner, dir, files, argv: ["cargo", "test", "--locked", "--no-fail-fast", ...target.split(" ")] }
  })
}

export const scanChanges = (changed, readBase, readHead, existsInBase, existsInHead) => {
  const runs = []
  const unjudged = []
  const remove = []
  const restore = []
  const rewrite = []
  let code = false

  for (const { status, filePath } of changed) {
    if (isTestFile(filePath)) {
      if (status === "D") continue

      if (isCutOffRustUnit(status, filePath, existsInBase)) {
        unjudged.push({
          file: filePath,
          result: "none",
          detail: "new Rust unit test file cut off by restored base module",
        })
        continue
      }

      const run = testRunFor(filePath, existsInHead)

      if (run) runs.push(run)
      continue
    }

    if (status === "M" && RUST_CRATE.test(filePath) && filePath.includes("/src/")) {
      const baseText = readBase(filePath)
      const headText = readHead(filePath)
      const merged = withInlineTests(baseText, headText)

      if (merged !== null && merged !== baseText) {
        const run = rustTarget(filePath, existsInHead)

        if (run) runs.push(run)
        rewrite.push({ filePath, content: merged })

        if (merged !== headText) code = true
        continue
      }
    }

    if (!isNonCode(filePath)) code = true

    if (status === "A") remove.push(filePath)
    else restore.push(filePath)
  }

  const commands = buildCommands(runs)
  const cliBuild = code && runs.some((run) => CLI_BUILD_TEST.test(run.file))
  const playBuild = code && commands.some((command) => command.runner === "play")
  const has = (runner) => code && commands.some((command) => command.runner === runner)

  const needs = {
    node: cliBuild || has("vitest"),
    go: cliBuild || has("go"),
    rust: playBuild || has("rust"),
    play: playBuild,
  }

  return { code, commands, unjudged, remove, restore, rewrite, cliBuild, playBuild, needs }
}

export const vitestResults = (repo, files, reportText, rawOutput) => {
  let suites = []

  try {
    const parsed = JSON.parse(reportText)

    if (Array.isArray(parsed?.testResults)) suites = parsed.testResults
  } catch {}

  return files.map((file) => {
    const suite = suites.find((entry) => entry?.name && path.resolve(entry.name) === path.resolve(repo, file))

    if (!suite) return { file, result: "broken", detail: tailOf(rawOutput) }
    const assertions = Array.isArray(suite.assertionResults) ? suite.assertionResults : []
    const failed = assertions.filter((entry) => entry.status === "failed")

    if (failed.length > 0) {
      return {
        file,
        result: "failed",
        detail: headOf(
          failed.flatMap((entry) => [entry.fullName, ...(entry.failureMessages ?? [])]).join("\n") || rawOutput,
        ),
      }
    }

    if (suite.status === "failed") return { file, result: "broken", detail: headOf(suite.message || rawOutput) }

    return assertions.some((entry) => entry.status === "passed")
      ? { file, result: "passed", detail: "" }
      : { file, result: "none", detail: "no tests ran" }
  })
}

export const goOutcome = (status, rawOutput) => {
  let passed = false
  const failed = new Set()
  const all = []
  const byTest = new Map()

  for (const line of rawOutput.split(/\r?\n/)) {
    if (!line.trim()) continue

    try {
      const event = JSON.parse(line)

      if (event.Output) {
        const text = event.Output.replace(/\r?\n$/, "")

        all.push(text)

        if (event.Test) {
          const list = byTest.get(event.Test) ?? []

          list.push(text)
          byTest.set(event.Test, list)
        }
      }

      if (event.Test && event.Action === "fail") failed.add(event.Test)
      else if (event.Test && event.Action === "pass") passed = true
    } catch {
      all.push(line)
    }
  }

  if (failed.size > 0) {
    const chosen = [...failed].flatMap((name) => byTest.get(name) ?? [])

    return { result: "failed", detail: tailOf(chosen.length > 0 ? chosen.join("\n") : all.join("\n")) }
  }

  if (status === 0) return { result: passed ? "passed" : "none", detail: passed ? "" : "no tests ran" }

  return { result: "broken", detail: tailOf(all.join("\n")) }
}

export const rustOutcome = (status, stdout, stderr = "") => {
  const out = stripAnsi(stdout)

  if (/^test .+ \.\.\. FAILED$/m.test(out)) {
    const at = out.search(/^failures:\r?\n/m)

    return { result: "failed", detail: at >= 0 ? headOf(out.slice(at)) : tailOf(out) }
  }

  if (status !== 0) return { result: "broken", detail: tailOf(stderr || out) }

  return /^test result: \w+\. [1-9]/m.test(out)
    ? { result: "passed", detail: "" }
    : { result: "none", detail: "no tests ran" }
}

export const playOutcome = (status, rawOutput) => {
  const output = stripAnsi(rawOutput)

  if (status === 0) return { result: "passed", detail: "" }

  if (/^\s*not so: /m.test(output)) {
    const hits = output.split(/\r?\n/).filter((line) => /^\s*not so: |^failed: /.test(line))

    return { result: "failed", detail: bound(hits.slice(-25), true) }
  }

  return { result: "broken", detail: tailOf(output) }
}

const OUTCOMES = { go: goOutcome, rust: rustOutcome, play: playOutcome }

const LABEL = {
  failed: "**failed** (proves fix)",
  passed: "**passed**",
  broken: "**not judged**",
  none: "**not judged**",
}

const HEADLINE = {
  nothing: "Nothing to prove: only tests or docs changed.",
  proven: "✅ Proven: at least one changed test fails without the fix.",
  not_proven:
    "❌ Not proven: the changed tests pass without the fix too. Tighten a test so it fails against the base code.",
  no_tests:
    "❌ Not proven: no test changed with this bug fix. Add a test that fails without the fix, or add `Prove: N/A: <why>` to the pull request description.",
  unprovable:
    "⚠️ Not proven automatically: no changed test could be judged against the base code. Test through an interface on the base branch, or add `Prove: N/A: <why>` to the pull request description.",
}

export const verdict = (entries) => {
  if (entries.length === 0) return "no_tests"

  if (entries.some((entry) => entry.result === "failed")) return "proven"

  return entries.some((entry) => entry.result === "broken" || entry.result === "none") ? "unprovable" : "not_proven"
}

export const waiver = (body) =>
  String(body ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .match(/^[ \t]*(?:[-*][ \t]+)?Prove: N\/A[:：][ \t]*(\S.*?)[ \t\r]*$/m)?.[1] ?? null

export const formatReport = (state, entries, reason) => {
  const safeReason = reason ? reason.replace(/[<>`]/g, "") : null
  const waived = (state === "no_tests" || state === "unprovable") && safeReason !== null

  const lines = [
    "## Prove",
    "",
    waived ? `⚠️ Not proven automatically; author's reason: ${safeReason}` : HEADLINE[state],
  ]

  if (state !== "proven" && state !== "nothing" && !waived) {
    lines.push("", "After editing the pull request description or labels, push a commit or re-run failed jobs.")
  }

  if (entries.length > 0) lines.push("", ...entries.map((entry) => `- \`${entry.file}\`: ${LABEL[entry.result]}`))

  for (const entry of entries) {
    if (entry.result !== "passed" && entry.detail)
      lines.push("", `### ${entry.file}`, "", "~~~text", entry.detail, "~~~")
  }

  return `${lines.join("\n")}\n`.slice(0, 500_000)
}

const git = (repo, ...args) =>
  childProcess.execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 << 20 })

const gitExists = (repo, ref, filePath) =>
  childProcess.spawnSync("git", ["-C", repo, "cat-file", "-e", `${ref}:${filePath}`]).status === 0

const runProcess = (cwd, [cmd, ...args], extraEnv = {}) => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(?:GITHUB_(?:STEP_SUMMARY|OUTPUT|ENV|PATH|STATE|TOKEN)|GH_TOKEN|PR_BODY|TURBO_TOKEN)$/.test(key),
    ),
  )

  const ran = childProcess.spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 << 20,
    env: { ...env, ...extraEnv },
  })

  const stdout = ran.stdout ?? ""
  const stderr = `${ran.stderr ?? ""}${ran.error ? `\n${ran.error.message}` : ""}`

  return { status: ran.status ?? 1, stdout, stderr, output: `${stdout}${stderr}` }
}

const prebuildError = (enabled, cwd, argv) => {
  if (!enabled) return null
  const built = runProcess(cwd, argv)

  return built.status === 0 ? null : tailOf(built.output)
}

const runVitest = (repo, command) => {
  const reportFile = path.join(os.tmpdir(), `vibest-prove-${crypto.randomUUID()}.json`)

  try {
    const ran = runProcess(path.join(repo, command.dir), [
      "bun",
      "./node_modules/vitest/vitest.mjs",
      "run",
      "--config",
      command.config,
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${reportFile}`,
      ...command.files,
    ])

    return vitestResults(
      repo,
      command.files,
      fs.existsSync(reportFile) ? fs.readFileSync(reportFile, "utf8") : "",
      ran.output,
    )
  } finally {
    fs.rmSync(reportFile, { force: true })
  }
}

const executePlan = (repo, plan) => {
  if (!plan.code) return { state: "nothing", entries: [] }
  const entries = [...plan.unjudged]
  const cliError = prebuildError(plan.cliBuild, repo, ["pnpm", "exec", "turbo", "run", "build", "--filter=@vibest/cli"])
  const playError = prebuildError(plan.playBuild, path.join(repo, "packages/desktop"), ["cargo", "build", "--locked"])
  const desktopBin = path.resolve(repo, "packages/desktop/target/debug/vibest-desktop")

  for (const command of plan.commands) {
    if (command.runner === "vitest") {
      entries.push(
        ...(cliError && command.files.some((file) => CLI_BUILD_TEST.test(file))
          ? command.files.map((file) => ({ file, result: "broken", detail: cliError }))
          : runVitest(repo, command)),
      )
      continue
    }

    if (command.runner === "play" && playError) {
      entries.push(...command.files.map((file) => ({ file, result: "broken", detail: playError })))
      continue
    }

    const ran = runProcess(
      path.join(repo, command.dir),
      command.argv,
      command.runner === "play" ? { DESKTOP_BIN: desktopBin } : {},
    )

    const checked =
      command.runner === "rust"
        ? rustOutcome(ran.status, ran.stdout, ran.stderr)
        : OUTCOMES[command.runner](ran.status, ran.output)

    entries.push(...command.files.map((file) => ({ file, ...checked })))
  }

  return { state: verdict(entries), entries }
}

const main = (args) => {
  const [mode, repo, planFile, base = "HEAD^1", head = "HEAD"] = args

  if (!repo || !planFile || (mode !== "plan" && mode !== "run")) {
    throw new Error("usage: prove.mjs plan <repo> <plan-file> [base] [head] | run <repo> <plan-file>")
  }

  if (mode === "plan") {
    const fields = git(repo, "diff", "--no-renames", "--name-status", "-z", base, head).split("\0")
    const changed = []

    for (let index = 0; index + 1 < fields.length; index += 2)
      changed.push({ status: fields[index], filePath: fields[index + 1] })

    const plan = scanChanges(
      changed,
      (filePath) => git(repo, "show", `${base}:${filePath}`),
      (filePath) => git(repo, "show", `${head}:${filePath}`),
      (filePath) => gitExists(repo, base, filePath),
      (filePath) => gitExists(repo, head, filePath),
    )

    if (plan.code && plan.commands.length > 0) {
      for (const filePath of plan.remove) fs.rmSync(path.join(repo, filePath), { force: true })

      if (plan.restore.length > 0) git(repo, "restore", `--source=${base}`, "--worktree", "--", ...plan.restore)

      for (const { filePath, content } of plan.rewrite) fs.writeFileSync(path.join(repo, filePath), content)
    }

    const { code, commands, unjudged, cliBuild, playBuild, needs } = plan

    fs.writeFileSync(planFile, JSON.stringify({ code, commands, unjudged, cliBuild, playBuild }))

    if (process.env.GITHUB_OUTPUT) {
      for (const [key, value] of Object.entries(needs))
        fs.appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`)
    }

    return 0
  }

  const { state, entries } = executePlan(repo, JSON.parse(fs.readFileSync(planFile, "utf8")))
  const reason = state === "no_tests" || state === "unprovable" ? waiver(process.env.PR_BODY) : null
  const text = formatReport(state, entries, reason)
  const stop = crypto.randomUUID()

  console.log(`::stop-commands::${stop}\n${text}\n::${stop}::`)

  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)

  return state === "proven" || state === "nothing" || reason !== null ? 0 : 1
}

if (process.argv[1] && url.fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)))
}
