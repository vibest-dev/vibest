#!/usr/bin/env node
import childProcess from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import url from "node:url"

const INLINE_TEST = /^#\[cfg\(test\)\]\r?\n(?:#\[[^\]]*\]\r?\n)*(?:pub(?:\([^)]*\))? )?mod (\w+) \{$/m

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
const CLI_BUILD_TEST = /^packages\/(?:cli\/test\/[^/]+\.test\.ts|harness-(?:agy|grok|qwen)\/test\/)/

const SUPPORT = [
  /^(?:packages|apps|tools)\/[^/]+\/test\//,
  /^packages\/[^/]+\/(?:fakes|fixtures)\//,
  /^go\/(?:.+\/)?testdata\//,
  /^go\/internal\/testkit\//,
  /^packages\/desktop\/(?:apps|crates|features)\/[^/]+\/(?:tests|fixtures)\//,
  /^packages\/desktop\/(?:apps|crates|features)\/[^/]+\/src\/(?:.+\/)?testing\.rs$/,
]

const UNJUDGED_VITEST =
  /is not a function|is not a constructor|Cannot find (?:module|package)|Failed to resolve import|ERR_MODULE_NOT_FOUND|does not provide an export named|No matching export|is not exported by|Export named .+ not found/i

const PLAY_FAILURE = /^\s*(?:not so: |script: no element )/m

const STRIP_ENV = /^(?:GITHUB_(?:STEP_SUMMARY|OUTPUT|ENV|PATH|STATE|TOKEN)|GH_TOKEN|PR_BODY|TURBO_TOKEN)$/
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, "g")
const stripAnsi = (text) => text.replace(ANSI, "")
const realPath = (filePath) => (fs.existsSync(filePath) ? fs.realpathSync(filePath) : path.resolve(filePath))
const pushMap = (map, key, value) => (map.has(key) ? map.get(key).push(value) : map.set(key, [value]))

const bound = (lines, keepTail) => {
  const joined = lines
    .map((line) => line.slice(0, 240))
    .join("\n")
    .replaceAll("~~~", "~ ~ ~")

  return keepTail ? joined.slice(-2000) : joined.slice(0, 2000)
}

const headOf = (raw) => bound(stripAnsi(raw).trim().split(/\r?\n/).slice(0, 25), false)
const tailOf = (raw) => bound(stripAnsi(raw).trim().split(/\r?\n/).slice(-25), true)

const jsonLines = (text, onEvent, onRaw) => {
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue

    try {
      onEvent(JSON.parse(line))
    } catch {
      onRaw?.(line)
    }
  }
}

export const isNonCode = (filePath) =>
  !filePath.startsWith("skills/") && (/^(?:docs\/|\.agents\/|\.claude\/)/.test(filePath) || /\.mdx?$/.test(filePath))

const inlineModule = (source) => {
  const match = INLINE_TEST.exec(source)

  if (!match) return null
  const tail = source.slice(match.index).trimEnd()

  return tail.search(/^\}$/m) === tail.length - 1 ? { start: match.index, name: match[1] } : null
}

export const withInlineTests = (base, head) => {
  const headMod = inlineModule(head)

  if (!headMod) return null
  const baseMod = inlineModule(base)

  return (baseMod ? base.slice(0, baseMod.start) : `${base}\n`) + head.slice(headMod.start)
}

const goTestNames = (source) =>
  [...source.matchAll(/^func (Test(?!Main\s*\()(?:[A-Z0-9_]\w*)?)\s*\(/gm)].map((match) => match[1])

const rustRun = (filePath, existsInHead, inlineMod = null) => {
  const match = RUST_CRATE.exec(filePath)

  if (!match) return null
  const [, crate, rest, testSeg] = match

  const make = (flag, targetSrc, prefix) => ({
    key: targetSrc,
    runner: "rust",
    crate,
    flag,
    targetSrc,
    item: { file: filePath, prefix },
  })

  if (rest.startsWith("tests/")) {
    const targetSrc = [`${crate}/tests/${testSeg}.rs`, `${crate}/tests/${testSeg}/main.rs`].find(existsInHead)

    return targetSrc ? make(`--test ${testSeg}`, targetSrc, "") : null
  }

  const src =
    !inlineMod && filePath.endsWith("_tests.rs") && existsInHead(filePath.replace(/_tests\.rs$/, ".rs"))
      ? rest.replace(/_tests\.rs$/, "/tests.rs")
      : rest

  const mod = src
    .replace(/^src\//, "")
    .replace(inlineMod ? /(?:^|\/)(?:lib|mod)\.rs$|\.rs$/ : /(?:^|\/)mod\.rs$|\.rs$/, "")
    .replaceAll("/", "::")

  return make("--lib", `${crate}/src/lib.rs`, `${[mod, inlineMod].filter(Boolean).join("::")}::`)
}

const isCutOffRustUnit = (status, filePath, existsInBase) =>
  status === "A" &&
  RUST_UNIT_FILE.test(filePath) &&
  !(RUST_SRC_TESTS_SUB.test(filePath) && existsInBase(`${path.posix.dirname(filePath)}/mod.rs`))

export const classify = (filePath, existsInHead) => {
  for (const pattern of VITEST) {
    const match = pattern.exec(filePath)

    if (!match) continue
    const dir = `${filePath.split("/")[0]}/${match[1]}`
    const config = existsInHead(`${dir}/vitest.config.ts`) ? "vitest.config.ts" : "@vibest/vitest/config"

    return { key: `vitest ${dir}`, runner: "vitest", dir, config, item: filePath }
  }

  const goMatch = GO_TEST.exec(filePath)

  if (goMatch) {
    const sub = path.posix.dirname(goMatch[1])
    const target = sub === "." ? "." : `./${sub}`

    return { key: `go ${target}`, runner: "go", target, item: { file: filePath, tests: [] } }
  }

  const playMatch = PLAY_SCRIPT.exec(filePath)

  if (playMatch) return { key: `play ${filePath}`, runner: "play", target: playMatch[1], item: filePath }

  if (RUST_CRATE.test(filePath) && (filePath.includes("/tests/") || RUST_UNIT_FILE.test(filePath))) {
    return rustRun(filePath, existsInHead) ?? "support"
  }

  return SUPPORT.some((pattern) => pattern.test(filePath)) ? "support" : null
}

const buildCommands = (runs) => {
  const groups = new Map()

  for (const { key, item, ...cmd } of runs) {
    const existing = groups.get(key)

    if (existing) existing.files.push(item)
    else groups.set(key, { ...cmd, files: [item] })
  }

  return [...groups.values()]
}

const hasCliBuild = (commands) =>
  commands.some((command) => command.runner === "vitest" && command.files.some((file) => CLI_BUILD_TEST.test(file)))

export const scanChanges = (changed, readBase, readHead, existsInBase, existsInHead) => {
  const runs = []
  const unjudged = []
  const remove = []
  const restore = []
  const rewrite = []
  let code = false

  for (const { status, filePath } of changed) {
    const kind = classify(filePath, existsInHead)

    if (kind) {
      if (status === "D" || kind === "support") continue

      if (isCutOffRustUnit(status, filePath, existsInBase)) {
        unjudged.push({
          file: filePath,
          result: "unjudged",
          detail: "new Rust unit test file cut off by restored base module",
        })
        continue
      }

      if (kind.runner === "go") {
        kind.item.tests = goTestNames(readHead(filePath))

        if (kind.item.tests.length === 0) continue
      }

      runs.push(kind)
      continue
    }

    if (status === "M" && RUST_CRATE.test(filePath) && filePath.includes("/src/")) {
      const baseText = readBase(filePath)
      const headText = readHead(filePath)
      const headMod = inlineModule(headText)
      const merged = headMod ? withInlineTests(baseText, headText) : null

      if (merged !== null && merged !== baseText) {
        const run = rustRun(filePath, existsInHead, headMod.name)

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
  const has = (runner) => code && commands.some((command) => command.runner === runner)

  const needs = {
    node: has("vitest"),
    go: has("go") || (code && hasCliBuild(commands)),
    rust: has("rust") || has("play"),
    play: has("play"),
  }

  return { code, commands, unjudged, remove, restore, rewrite, needs }
}

export const vitestOutcome = (repo, files, reportText, rawOutput) => {
  let suites = []

  try {
    const parsed = JSON.parse(reportText)

    if (Array.isArray(parsed?.testResults)) suites = parsed.testResults
  } catch {}

  const detailOf = (list) =>
    headOf(list.flatMap((entry) => [entry.fullName, ...(entry.failureMessages ?? [])]).join("\n") || rawOutput)

  const missingApi = (entry) =>
    entry.failureMessages?.length > 0 && entry.failureMessages.every((message) => UNJUDGED_VITEST.test(message))

  return files.map((file) => {
    const wanted = realPath(path.join(repo, file))
    const suite = suites.find((entry) => entry?.name && realPath(entry.name) === wanted)

    if (!suite) return { file, result: "unjudged", detail: tailOf(rawOutput) }
    const assertions = Array.isArray(suite.assertionResults) ? suite.assertionResults : []
    const failed = assertions.filter((entry) => entry.status === "failed")
    const realFailed = failed.filter((entry) => !missingApi(entry))

    if (realFailed.length > 0) return { file, result: "failed", detail: detailOf(realFailed) }

    if (failed.length > 0) return { file, result: "unjudged", detail: detailOf(failed) }

    if (suite.status === "failed") return { file, result: "unjudged", detail: headOf(suite.message || rawOutput) }

    return assertions.some((entry) => entry.status === "passed")
      ? { file, result: "passed", detail: "" }
      : { file, result: "unjudged", detail: "no tests ran" }
  })
}

export const goOutcome = (files, status, rawOutput) => {
  const passed = new Set()
  const failed = new Set()
  const all = []
  const byTest = new Map()

  jsonLines(
    rawOutput,
    (event) => {
      const root = event.Test ? event.Test.split("/")[0] : null

      if (event.Output) {
        const text = event.Output.replace(/\r?\n$/, "")

        all.push(text)

        if (root) pushMap(byTest, root, text)
      }

      if (root && event.Action === "fail") failed.add(root)
      else if (root && event.Action === "pass") passed.add(root)
    },
    (line) => all.push(line),
  )

  return files.map(({ file, tests }) => {
    const ownFailed = tests.filter((name) => failed.has(name))

    if (ownFailed.length > 0) {
      const chosen = ownFailed.flatMap((name) => byTest.get(name) ?? [])

      return { file, result: "failed", detail: tailOf(chosen.length > 0 ? chosen.join("\n") : all.join("\n")) }
    }

    if (tests.some((name) => passed.has(name))) return { file, result: "passed", detail: "" }

    return { file, result: "unjudged", detail: status !== 0 ? tailOf(all.join("\n")) : "no tests ran" }
  })
}

export const parseCargoJson = (stdout, stderr = "") => {
  const binaries = new Map()
  const errors = new Map()
  const allErrors = []

  jsonLines(stdout, (msg) => {
    if (msg.reason === "compiler-artifact" && msg.profile?.test && msg.executable && msg.target?.src_path) {
      binaries.set(realPath(msg.target.src_path), msg.executable)
    } else if (msg.reason === "compiler-message" && msg.message?.level === "error" && msg.message?.rendered) {
      allErrors.push(msg.message.rendered)

      if (msg.target?.src_path) pushMap(errors, realPath(msg.target.src_path), msg.message.rendered)
    }
  })

  return { binaries, errors, allErrors, stderr }
}

export const rustOutcome = (files, status, stdout, stderr = "") => {
  const out = stripAnsi(stdout)
  const failed = [...out.matchAll(/^test (\S+) \.\.\. FAILED$/gm)].map((match) => match[1])
  const passed = [...out.matchAll(/^test (\S+) \.\.\. ok$/gm)].map((match) => match[1])
  const byTest = new Map()

  for (const match of out.matchAll(
    /^---- (\S+) stdout ----\r?\n([\s\S]*?)(?=^---- \S+ stdout ----|^failures:\r?\n {4})/gm,
  )) {
    byTest.set(match[1], `---- ${match[1]} stdout ----\n${match[2].trimEnd()}`)
  }

  return files.map(({ file, prefix }) => {
    const matches = (name) => !prefix || name.startsWith(prefix)
    const ownFailed = failed.filter(matches)

    if (ownFailed.length > 0) {
      const detail = headOf(ownFailed.map((name) => byTest.get(name) ?? `test ${name} ... FAILED`).join("\n\n"))

      return { file, result: "failed", detail }
    }

    if (passed.some(matches)) return { file, result: "passed", detail: "" }

    return { file, result: "unjudged", detail: status !== 0 ? tailOf(stderr || out) : "no tests ran" }
  })
}

export const playOutcome = (files, status, rawOutput) => {
  const output = stripAnsi(rawOutput)

  if (status === 0) return files.map((file) => ({ file, result: "passed", detail: "" }))

  if (PLAY_FAILURE.test(output)) {
    const hits = output.split(/\r?\n/).filter((line) => PLAY_FAILURE.test(line) || line.startsWith("failed: "))
    const detail = bound(hits.slice(-25), true)

    return files.map((file) => ({ file, result: "failed", detail }))
  }

  const detail = tailOf(output)

  return files.map((file) => ({ file, result: "unjudged", detail }))
}

const LABEL = { failed: "**failed** (proves fix)", passed: "**passed**", unjudged: "**not judged**" }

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

  return entries.some((entry) => entry.result === "unjudged") ? "unprovable" : "not_proven"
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

  for (const entry of entries) {
    lines.push("", `- \`${entry.file}\`: ${LABEL[entry.result]}`)

    if (entry.result !== "passed" && entry.detail) lines.push("~~~text", entry.detail, "~~~")
  }

  return `${lines.join("\n")}\n`.slice(0, 500_000)
}

const git = (repo, ...args) =>
  childProcess.execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 64 << 20 })

const gitExists = (repo, ref, filePath) =>
  childProcess.spawnSync("git", ["-C", repo, "cat-file", "-e", `${ref}:${filePath}`]).status === 0

const runProcess = (cwd, [cmd, ...args], extraEnv = {}) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !STRIP_ENV.test(key)))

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

const prebuildError = (cwd, argv) => {
  const built = runProcess(cwd, argv)

  return built.status === 0 ? null : tailOf(built.output)
}

const runVitest = (repo, command) => {
  const reportFile = path.join(os.tmpdir(), `vibest-prove-${crypto.randomUUID()}.json`)

  try {
    const argv = [
      "bun",
      "./node_modules/vitest/vitest.mjs",
      "run",
      "--config",
      command.config,
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${reportFile}`,
      ...command.files,
    ]

    const ran = runProcess(path.join(repo, command.dir), argv)
    const report = fs.existsSync(reportFile) ? fs.readFileSync(reportFile, "utf8") : ""

    return vitestOutcome(repo, command.files, report, ran.output)
  } finally {
    fs.rmSync(reportFile, { force: true })
  }
}

const runRust = (repo, targets) => {
  const flags = [...new Set(targets.map((target) => target.flag))].flatMap((flag) => flag.split(" "))
  const argv = ["cargo", "test", "--locked", "--no-run", "--no-fail-fast", "--message-format=json", ...flags]
  const built = runProcess(path.join(repo, "packages/desktop"), argv)
  const compiled = parseCargoJson(built.stdout, built.stderr)

  return targets.flatMap((target) => {
    const key = realPath(path.join(repo, target.targetSrc))
    const exe = compiled.binaries.get(key)

    if (!exe) {
      const detail = tailOf(
        (compiled.errors.get(key) ?? compiled.allErrors).join("\n") || compiled.stderr || "could not build test target",
      )

      return target.files.map(({ file }) => ({ file, result: "unjudged", detail }))
    }

    const filters = target.files.every((entry) => entry.prefix)
      ? [...new Set(target.files.map((entry) => entry.prefix))]
      : []

    const crateDir = path.join(repo, target.crate)
    const ran = runProcess(crateDir, [exe, ...filters], { CARGO_MANIFEST_DIR: path.resolve(crateDir) })

    return rustOutcome(target.files, ran.status, ran.stdout, ran.stderr)
  })
}

const executePlan = (repo, plan) => {
  if (!plan.code) return { state: "nothing", entries: [] }

  const cliError = hasCliBuild(plan.commands)
    ? prebuildError(repo, ["pnpm", "exec", "turbo", "run", "build", "--filter=@vibest/cli"])
    : null

  const playError = plan.commands.some((command) => command.runner === "play")
    ? prebuildError(path.join(repo, "packages/desktop"), ["cargo", "build", "--locked"])
    : null

  const desktopBin = path.resolve(repo, "packages/desktop/target/debug/vibest-desktop")
  const rustTargets = plan.commands.filter((command) => command.runner === "rust")

  const entries = [
    ...plan.unjudged,
    ...(rustTargets.length > 0 ? runRust(repo, rustTargets) : []),
    ...plan.commands.flatMap((command) => {
      if (command.runner === "rust") return []

      if (command.runner === "vitest") {
        return cliError && command.files.some((file) => CLI_BUILD_TEST.test(file))
          ? command.files.map((file) => ({ file, result: "unjudged", detail: cliError }))
          : runVitest(repo, command)
      }

      if (command.runner === "go") {
        const ran = runProcess(path.join(repo, "go"), ["go", "test", "-json", "-count=1", command.target])

        return goOutcome(command.files, ran.status, ran.output)
      }

      if (playError) return command.files.map((file) => ({ file, result: "unjudged", detail: playError }))

      const ran = runProcess(path.join(repo, "packages/desktop"), ["bash", "scripts/play.sh", command.target], {
        DESKTOP_BIN: desktopBin,
      })

      return playOutcome(command.files, ran.status, ran.output)
    }),
  ]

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

    fs.writeFileSync(planFile, JSON.stringify({ code: plan.code, commands: plan.commands, unjudged: plan.unjudged }))

    if (process.env.GITHUB_OUTPUT) {
      for (const [key, value] of Object.entries(plan.needs))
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
