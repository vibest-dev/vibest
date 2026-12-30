#!/usr/bin/env node
import childProcess from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import url from "node:url"

const INLINE_TEST_MODULE = /^#\[cfg\(test\)\]\r?\n(?:#\[[^\]]*\]\r?\n)*(?:pub(?:\([^)]*\))? )?mod \w+ \{$/m

const RUST_TEST_FN =
  /#\[(?:\w+::)?test(?:\([^\]]*\))?\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/g

const GO_TEST_FN = /^func\s+(Test\w+)\s*\(/gm

const VITEST_PATTERNS = [
  /^packages\/(?!runtime-rex\/)([^/]+)\/test\/.+\.test\.tsx?$/,
  /^packages\/(runtime-rex)\/test\/unit\/.+\.test\.ts$/,
  /^apps\/([^/]+)\/test\/.+\.test\.tsx?$/,
  /^apps\/(vibest-herdr-app-layout)\/(?:[^/]+|src\/(?:mods\/[^/]+|shared)\/[^/]+)\.test\.ts$/,
  /^tools\/(eval)\/test\/.+\.test\.ts$/,
  /^tools\/(oxlint)\/.+\.test\.mjs$/,
]

const BUN_TEST = /^(e2e|replay|acceptance|tools\/verify)\/(test\/.+\.test\.[cm]?[jt]s)$/
const GO_TEST = /^(go|skills)\/(.+)_test\.go$/
const GO_TESTDATA = /^(go|skills)\/(?:(.+)\/)?testdata\/.+$/
const RUST_INTEGRATION = /^(packages\/desktop\/(?:apps|crates|features)\/[^/]+)\/tests\/([^/]+?)(?:\.rs$|\/.+\.rs$)/

const RUST_SEPARATE_UNIT =
  /^(packages\/desktop\/(?:apps|crates|features)\/[^/]+)\/src\/(?:.+\/)?(?:tests\.rs|.+_tests\.rs|tests\/.+\.rs)$/

const RUST_SOURCE = /^(packages\/desktop\/(?:apps|crates|features)\/[^/]+)\/src\/.+\.rs$/
const DESKTOP_PLAY = /^packages\/desktop\/((?:apps|crates|features)\/[^/]+\/scripts\/.+\.json)$/
const DESKTOP_PAGE_TEST = "packages/desktop/scripts/test-page.mjs"
const CLI_BUILD_TEST = /^packages\/(?:cli\/test\/[^/]+\.test\.ts|harness-(?:agy|grok)\/test\/)/

const TEST_SUPPORT = [
  /^(?:packages|apps|tools)\/[^/]+\/test\//,
  /^packages\/[^/]+\/(?:fakes|fixtures)\//,
  /^(?:e2e|replay|acceptance)\/test\//,
  /^go\/internal\/testkit\//,
  /^packages\/desktop\/(?:apps|crates|features)\/[^/]+\/(?:tests|fixtures)\//,
  /^packages\/desktop\/(?:apps|crates|features)\/[^/]+\/src\/(?:.+\/)?testing\.rs$/,
]

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, "g")

const TELLING =
  /FAILED|--- (?:FAIL|PASS):|^=== RUN|_test\.go:\d+:|panic:|panicked|assert|AssertionError|left:|right:|expected|actual|not so:|called Tx::live_only|^failed:|No such file or directory|^jq: error:|unknown scene|Test Files|^\s*Tests\s+|\(fail\)|\(pass\)|^\s*FAIL\s|^error(?:\[E\d+\])?:|could not compile|\[build failed\]|Cannot find |SyntaxError:|Failed to resolve|test result:/i

const stripAnsi = (text) => text.replace(ANSI, "")

export const isNonCode = (filePath) =>
  !filePath.startsWith("skills/") && (/^(?:docs\/|\.agents\/|\.claude\/)/.test(filePath) || /\.mdx?$/.test(filePath))

export const isTestFile = (filePath) =>
  filePath === DESKTOP_PAGE_TEST ||
  VITEST_PATTERNS.some((pattern) => pattern.test(filePath)) ||
  BUN_TEST.test(filePath) ||
  GO_TEST.test(filePath) ||
  GO_TESTDATA.test(filePath) ||
  RUST_INTEGRATION.test(filePath) ||
  RUST_SEPARATE_UNIT.test(filePath) ||
  DESKTOP_PLAY.test(filePath) ||
  TEST_SUPPORT.some((pattern) => pattern.test(filePath))

export const rustTestNames = (source) => [...source.matchAll(RUST_TEST_FN)].map((match) => match[1])

export const goTestNames = (source) => [...source.matchAll(GO_TEST_FN)].map((match) => match[1])

export const inlineModuleStart = (source) => {
  const start = source.search(INLINE_TEST_MODULE)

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

export const testRunFor = (filePath, readHead, existsInHead) => {
  if (filePath === DESKTOP_PAGE_TEST) {
    return { runner: "node", dir: "packages/desktop", file: filePath, target: "scripts/test-page.mjs", names: [] }
  }

  for (const pattern of VITEST_PATTERNS) {
    const match = pattern.exec(filePath)

    if (match) {
      const dir = `${filePath.split("/")[0]}/${match[1]}`
      const config = existsInHead(`${dir}/vitest.config.ts`) ? "vitest.config.ts" : "@vibest/vitest/config"

      return { runner: "vitest", dir, config, file: filePath, names: [] }
    }
  }

  const bunMatch = BUN_TEST.exec(filePath)

  if (bunMatch) {
    return { runner: "bun", dir: bunMatch[1], file: filePath, target: bunMatch[2], names: [] }
  }

  const goMatch = GO_TEST.exec(filePath)

  if (goMatch) {
    const moduleDir = goMatch[1]
    const subDir = path.posix.dirname(goMatch[2])
    const pkg = subDir === "." ? "." : `./${subDir}`

    return { runner: "go", dir: moduleDir, file: filePath, target: pkg, names: goTestNames(readHead(filePath)) }
  }

  const goDataMatch = GO_TESTDATA.exec(filePath)

  if (goDataMatch) {
    const moduleDir = goDataMatch[1]
    const pkg = goDataMatch[2] ? `./${goDataMatch[2]}` : "."

    return { runner: "go", dir: moduleDir, file: filePath, target: pkg, names: [], wholePackage: true }
  }

  const playMatch = DESKTOP_PLAY.exec(filePath)

  if (playMatch) {
    return { runner: "play", dir: "packages/desktop", file: filePath, target: playMatch[1], names: [] }
  }

  const integrationMatch = RUST_INTEGRATION.exec(filePath)

  if (integrationMatch) {
    const names = rustTestNames(readHead(filePath))

    if (names.length === 0) return null
    const crateRel = path.posix.relative("packages/desktop", integrationMatch[1])

    return {
      runner: "rust",
      dir: "packages/desktop",
      file: filePath,
      target: `--manifest-path ${crateRel}/Cargo.toml --test ${integrationMatch[2]}`,
      names,
    }
  }

  const unitMatch = RUST_SEPARATE_UNIT.exec(filePath)

  if (unitMatch) {
    const names = rustTestNames(readHead(filePath))

    if (names.length === 0) return null
    const crate = unitMatch[1]
    const crateRel = path.posix.relative("packages/desktop", crate)
    const kind = existsInHead(`${crate}/src/lib.rs`) ? "--lib" : "--bins"

    return {
      runner: "rust",
      dir: "packages/desktop",
      file: filePath,
      target: `--manifest-path ${crateRel}/Cargo.toml ${kind}`,
      names,
    }
  }

  return null
}

const inlineRustRun = (filePath, headSource, existsInHead) => {
  const match = RUST_SOURCE.exec(filePath)

  if (!match) return null
  const start = inlineModuleStart(headSource)

  if (start < 0) return null
  const names = rustTestNames(headSource.slice(start))

  if (names.length === 0) return null
  const crate = match[1]
  const crateRel = path.posix.relative("packages/desktop", crate)
  const kind = existsInHead(`${crate}/src/lib.rs`) ? "--lib" : "--bins"

  return {
    runner: "rust",
    dir: "packages/desktop",
    file: filePath,
    target: `--manifest-path ${crateRel}/Cargo.toml ${kind}`,
    names,
  }
}

export const buildCommands = (runs) => {
  const grouped = new Map()

  for (const run of runs) {
    const key =
      run.runner === "go" || run.runner === "rust"
        ? `${run.runner} ${run.dir} ${run.target}`
        : `${run.runner} ${run.file}`

    const existing = grouped.get(key)

    if (existing) {
      existing.files.add(run.file)

      for (const name of run.names) existing.names.add(name)

      if (run.wholePackage || run.names.length === 0) existing.wholePackage = true
    } else {
      grouped.set(key, {
        runner: run.runner,
        dir: run.dir,
        config: run.config,
        target: run.target,
        files: new Set([run.file]),
        names: new Set(run.names),
        wholePackage: Boolean(run.wholePackage || (run.runner === "go" && run.names.length === 0)),
      })
    }
  }

  return [...grouped.values()].map((group) => {
    const files = [...group.files]
    const names = [...group.names]

    if (group.runner === "vitest") {
      return {
        runner: "vitest",
        dir: group.dir,
        files,
        title: `vitest: ${files[0]}`,
        argv: ["bun", "./node_modules/vitest/vitest.mjs", "run", "--config", group.config, files[0]],
      }
    }

    if (group.runner === "bun") {
      return {
        runner: "bun",
        dir: group.dir,
        files,
        title: `bun test: ${files[0]}`,
        argv: ["bun", "test", group.target],
      }
    }

    if (group.runner === "node") {
      return {
        runner: "node",
        dir: group.dir,
        files,
        title: `node: ${files[0]}`,
        argv: ["node", group.target],
      }
    }

    if (group.runner === "go") {
      const filter = !group.wholePackage && names.length > 0 ? ["-run", `^(${names.join("|")})$`] : []

      return {
        runner: "go",
        dir: group.dir,
        files,
        title: `go test (${group.dir}/${group.target === "." ? "" : group.target.slice(2)}): ${files.join(", ")}`,
        argv: ["go", "test", "-v", "-count=1", ...filter, group.target],
      }
    }

    if (group.runner === "play") {
      return {
        runner: "play",
        dir: group.dir,
        files,
        title: `desktop play: ${files[0]}`,
        argv: ["bash", "scripts/play.sh", group.target],
      }
    }

    const testLabel = names.length <= 3 ? names.join(", ") : `${names.length} tests`
    const targetLabel = group.target.replace(/^--manifest-path\s+([^/]+\/[^/]+)\/Cargo\.toml\s+/, "$1 ")

    return {
      runner: "rust",
      dir: group.dir,
      files,
      title: `cargo test (${targetLabel}): ${testLabel}`,
      argv: ["cargo", "test", "--locked", "--all-features", ...group.target.split(" "), "--", ...names],
    }
  })
}

export const outcome = (runner, status, rawOutput) => {
  const output = stripAnsi(rawOutput)

  if (runner === "vitest") {
    if (status === 0) return /^\s*Tests\s+[1-9]\d*\s+passed\b/m.test(output) ? "passed" : "none"

    if (/^\s*Tests\s+[1-9]\d*\s+failed\b/m.test(output)) return "failed"

    return "broken"
  }

  if (runner === "bun") {
    if (status === 0) return /\b[1-9]\d*\s+pass\b/m.test(output) ? "passed" : "none"

    if (/^\(fail\)\s|\b[1-9]\d*\s+fail\b/m.test(output)) return "failed"

    return "broken"
  }

  if (runner === "go") {
    if (status === 0) return /^--- PASS: /m.test(output) ? "passed" : "none"

    if (/^--- FAIL: /m.test(output) || (/^=== RUN\s+/m.test(output) && /^panic:/m.test(output))) return "failed"

    return "broken"
  }

  if (runner === "rust") {
    if (status === 0) return /^test result: \w+\. [1-9]/m.test(output) ? "passed" : "none"

    if (/^test .+ \.\.\. FAILED$/m.test(output)) return "failed"

    return "broken"
  }

  if (runner === "play") {
    if (status === 0) return "passed"

    if (/^\s*not so: |called Tx::live_only, but/m.test(output)) return "failed"

    if (/could not compile|^error(?:\[E\d+\])?: |^jq: error:|unknown scene|No such file or directory/m.test(output)) {
      return "broken"
    }

    if (/^failed: /m.test(output)) return "failed"

    return "broken"
  }

  if (status === 0) return "passed"

  if (
    /ERR_MODULE_NOT_FOUND|ERR_UNSUPPORTED_DIR_IMPORT|SyntaxError: |Cannot find (?:module|package)|No Chrome\/Chromium binary found|Browser startup timed out/.test(
      output,
    )
  ) {
    return "broken"
  }

  return "failed"
}

export const verdict = (results) => {
  if (results.length === 0) return "no_tests"

  if (results.some((entry) => entry.result === "failed")) return "proven"

  if (results.some((entry) => entry.result === "broken")) return "unprovable"

  if (results.some((entry) => entry.result === "passed")) return "not_proven"

  return "unprovable"
}

export const waiver = (body) =>
  String(body ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .match(/^[ \t]*(?:[-*][ \t]+)?Prove: N\/A[:：][ \t]*(\S.*?)[ \t\r]*$/m)?.[1] ?? null

export const telling = (rawOutput) => {
  const lines = stripAnsi(rawOutput).split(/\r?\n/)
  const hits = lines.filter((line) => TELLING.test(line))
  const chosen = hits.length > 0 ? hits.slice(-60) : lines.slice(-30)

  return chosen
    .map((line) => line.slice(0, 300))
    .join("\n")
    .replaceAll("~~~", "~ ~ ~")
}

const git = (repo, ...args) =>
  childProcess.execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 << 20 })

const gitShow = (repo, ref, filePath) => git(repo, "show", `${ref}:${filePath}`)

const gitExists = (repo, ref, filePath) =>
  childProcess.spawnSync("git", ["-C", repo, "cat-file", "-e", `${ref}:${filePath}`]).status === 0

const changedFiles = (repo, base, head) => {
  const fields = git(repo, "diff", "--no-renames", "--name-status", "-z", base, head).split("\0")
  const entries = []

  for (let index = 0; index + 1 < fields.length; index += 2) {
    entries.push({ status: fields[index], filePath: fields[index + 1] })
  }

  return entries
}

export const scanChanges = (changed, readBase, readHead, existsInHead) => {
  const runs = []
  const restore = []

  for (const { status, filePath } of changed) {
    if (isTestFile(filePath)) {
      if (status !== "D") {
        const run = testRunFor(filePath, readHead, existsInHead)

        if (run) runs.push(run)
      }

      continue
    }

    const isInlineCandidate = status === "M" && RUST_SOURCE.test(filePath)
    const headText = isInlineCandidate ? readHead(filePath) : null
    const baseText = isInlineCandidate ? readBase(filePath) : null
    const merged = baseText !== null && headText !== null ? withInlineTests(baseText, headText) : null
    const inlineChanged = merged !== null && merged !== baseText

    if (inlineChanged && headText !== null) {
      const run = inlineRustRun(filePath, headText, existsInHead)

      if (run) runs.push(run)
    }

    restore.push({ status, filePath, content: inlineChanged ? merged : null, headText })
  }

  const code = restore.some(
    (item) => !isNonCode(item.filePath) && (item.content === null || item.content !== item.headText),
  )

  return { runs, restore, code }
}

const scanRepo = (repo, base, head) =>
  scanChanges(
    changedFiles(repo, base, head),
    (filePath) => gitShow(repo, base, filePath),
    (filePath) => gitShow(repo, head, filePath),
    (filePath) => gitExists(repo, head, filePath),
  )

const putBack = (repo, base, restore) => {
  for (const { status, filePath, content } of restore) {
    const fullPath = path.join(repo, filePath)

    if (content !== null) {
      const current = fs.existsSync(fullPath) ? fs.readFileSync(fullPath, "utf8") : null

      if (current !== content) fs.writeFileSync(fullPath, content)
    } else if (status === "A") {
      if (fs.existsSync(fullPath)) fs.rmSync(fullPath, { force: true })
    } else {
      const unchanged =
        childProcess.spawnSync("git", ["-C", repo, "diff", "--quiet", base, "--", filePath]).status === 0

      if (!unchanged) git(repo, "checkout", base, "--", filePath)
    }
  }
}

const childEnv = (extra = {}) => {
  const env = {}

  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(?:GITHUB_(?:STEP_SUMMARY|OUTPUT|ENV|PATH|STATE)|PR_BODY|TURBO_TOKEN)$/.test(key)) {
      env[key] = value
    }
  }

  return { ...env, ...extra }
}

const runProcess = (cwd, argv, extraEnv = {}) => {
  const [cmd, ...args] = argv

  const ran = childProcess.spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 << 20,
    env: childEnv(extraEnv),
  })

  const output = `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error ? `\n${ran.error.message}` : ""}`

  return { status: ran.status ?? 1, output }
}

const labelFor = (result) => {
  if (result === "failed") return "**failed** (proves fix)"

  if (result === "passed") return "**passed** (did not catch bug)"

  if (result === "broken") return "**could not judge** (compile or load error)"

  return "**could not judge** (no tests ran)"
}

export const formatReport = (state, results, reason) => {
  const unjudged = results
    .filter((entry) => entry.result === "broken" || entry.result === "none")
    .flatMap((entry) => entry.files)

  const uniqueUnjudged = [...new Set(unjudged)]
  const safeReason = reason ? reason.replace(/[<>`]/g, "") : null

  let headline

  if (state === "nothing") {
    headline = "Nothing to prove: only tests or docs changed."
  } else if (state === "proven") {
    headline =
      "✅ Proven: at least one test fails without the fix. Read the failures below to confirm they show the bug."
  } else if (state === "not_proven") {
    headline =
      "❌ Not proven: the changed tests pass without the fix too, so they do not catch the bug. Tighten or rewrite a test so it fails against the base code."
  } else if (safeReason) {
    headline = `⚠️ Cannot be proven automatically; author's reason: ${safeReason}`
  } else if (state === "no_tests") {
    headline =
      "❌ Not proven: no test changed with this bug fix. Add a test that fails without the fix, or add a line `Prove: N/A: <why>` to the pull request description."
  } else {
    headline =
      "⚠️ Cannot be proven automatically: no changed test could be judged against the base code. Test through an interface that already exists on the base branch, or add a line `Prove: N/A: <why>` to the pull request description."
  }

  const parts = ["## Prove", "", headline]

  if (results.length > 0) {
    parts.push("", "| Test | Files | Without the fix |", "| --- | --- | --- |")

    for (const entry of results) {
      const files = entry.files.map((file) => `\`${file}\``).join(", ")

      parts.push(`| \`${entry.title}\` | ${files} | ${labelFor(entry.result)} |`)
    }
  }

  if (uniqueUnjudged.length > 0) {
    parts.push("", `Could not judge: ${uniqueUnjudged.map((file) => `\`${file}\``).join(", ")}`)
  }

  for (const entry of results) {
    parts.push("", `### ${entry.title}`, "", "~~~text", telling(entry.output), "~~~")
  }

  return `${parts.join("\n")}\n`.slice(0, 500_000)
}

export const planNeeds = (runs, code) => {
  const active = code ? runs : []
  const cliBuild = active.some((run) => CLI_BUILD_TEST.test(run.file))
  const node = cliBuild || active.some((run) => run.runner === "vitest" || run.runner === "bun")
  const go = cliBuild || active.some((run) => run.runner === "go")
  const play = active.some((run) => run.runner === "play")
  const rust = play || active.some((run) => run.runner === "rust")

  return { node, go, rust, play }
}

const proveRepo = (repo, base, head) => {
  const { runs, restore, code } = scanRepo(repo, base, head)

  if (!code) return { state: "nothing", results: [] }
  const commands = buildCommands(runs)

  if (commands.length === 0) return { state: "no_tests", results: [] }
  putBack(repo, base, restore)

  const needsCliBuild = runs.some((run) => CLI_BUILD_TEST.test(run.file))
  let cliBuildFailure = null

  if (needsCliBuild) {
    const built = runProcess(repo, ["pnpm", "exec", "turbo", "run", "build", "--filter=@vibest/cli"])

    if (built.status !== 0) cliBuildFailure = `Building @vibest/cli on base failed:\n${built.output}`
  }

  const hasPlay = commands.some((command) => command.runner === "play")
  let playBuildFailure = null

  if (hasPlay) {
    const built = runProcess(path.join(repo, "packages/desktop"), ["cargo", "build", "--locked"])

    if (built.status !== 0) playBuildFailure = built.output
  }

  const desktopBin = path.resolve(repo, "packages/desktop/target/debug/vibest-desktop")

  const results = commands.map((command) => {
    if (cliBuildFailure && command.files.some((file) => CLI_BUILD_TEST.test(file))) {
      return { ...command, result: "broken", output: cliBuildFailure }
    }

    if (command.runner === "play" && playBuildFailure) {
      return { ...command, result: "broken", output: playBuildFailure }
    }

    const extraEnv = command.runner === "play" ? { DESKTOP_BIN: desktopBin } : {}
    const ran = runProcess(path.join(repo, command.dir), command.argv, extraEnv)

    return { ...command, result: outcome(command.runner, ran.status, ran.output), output: ran.output }
  })

  return { state: verdict(results), results }
}

const emit = (name, value) => {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
}

const main = (args) => {
  const mode = args[0]
  const restoreFlag = args.includes("--restore")
  const positional = args.slice(1).filter((arg) => arg !== "--restore")
  const [repo, base = "HEAD^1", head = "HEAD"] = positional

  if (!repo || (mode !== "plan" && mode !== "run")) {
    throw new Error("usage: prove.mjs plan [--restore] <repo> [base] [head] | run <repo> [base] [head]")
  }

  if (mode === "plan") {
    const { runs, restore, code } = scanRepo(repo, base, head)
    const needs = planNeeds(runs, code)

    for (const [key, value] of Object.entries(needs)) emit(key, String(value))

    if (restoreFlag && code && runs.length > 0) putBack(repo, base, restore)

    return 0
  }

  const { state, results } = proveRepo(repo, base, head)
  const reason = state === "no_tests" || state === "unprovable" ? waiver(process.env.PR_BODY) : null
  const text = formatReport(state, results, reason)
  const stop = crypto.randomUUID()

  console.log(`::stop-commands::${stop}\n${text}\n::${stop}::`)

  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)

  return state === "proven" || state === "nothing" || reason !== null ? 0 : 1
}

if (process.argv[1] && url.fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)))
}
