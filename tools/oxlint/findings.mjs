import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import url from "node:url"

import { Predicate } from "effect"

export const root = url.fileURLToPath(new URL("../..", import.meta.url))

const scopedPattern = (pattern) => (pattern.startsWith("**/") ? pattern : `*/${pattern}`)

const configAt = (dir, rules = {}, slotted = false) => {
  const config = JSON.parse(fs.readFileSync(path.join(root, ".oxlintrc.json"), "utf8"))
  config.rules = { ...config.rules, ...rules }
  const absolute = (specifier) => path.join(root, specifier)
  config.jsPlugins = config.jsPlugins.map((plugin) =>
    Predicate.isString(plugin) ? absolute(plugin) : { ...plugin, specifier: absolute(plugin.specifier) },
  )

  if (slotted) {
    config.overrides = config.overrides.map((override) => ({
      ...override,
      files: override.files.map(scopedPattern),
    }))
    config.ignorePatterns = config.ignorePatterns.map((pattern) =>
      pattern.includes("/") ? scopedPattern(pattern) : pattern,
    )
  }

  const file = path.join(dir, "oxlintrc.json")
  fs.writeFileSync(file, JSON.stringify(config))

  return file
}

export const isAntiSlop = (code) => code.startsWith("anti-slop")

export const oxlintFindingsOf = (
  files,
  { scoped = false, rules, keep = (code) => !isAntiSlop(code), slotted = false } = {},
) => {
  const names = Object.keys(files)

  if (names.length === 0) return {}

  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibest-oxlint-")))

  try {
    for (const [file, source] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), source)
    }

    const run = childProcess.spawnSync(
      path.join(root, "node_modules/.bin/oxlint"),
      ["-c", scoped || rules ? configAt(dir, rules, slotted) : path.join(root, ".oxlintrc.json"), "-f", "json", dir],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    )

    if (run.error) throw run.error

    const findings = Object.fromEntries(names.map((file) => [file, []]))

    for (const d of JSON.parse(run.stdout).diagnostics)
      if (keep(d.code))
        findings[path.relative(dir, path.resolve(dir, d.filename)).replaceAll("\\", "/")].push(
          `${d.labels[0].span.line} ${d.code}`,
        )

    for (const list of Object.values(findings)) list.sort()

    return findings
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export const oxlintBatch = (options = {}) => {
  const entries = []
  let results

  const run = () => {
    if (results !== undefined) return results

    const files = {}

    for (const [slot, entry] of entries.entries())
      for (const [file, source] of Object.entries(entry)) files[`${slot}/${file}`] = source

    const all = oxlintFindingsOf(files, { ...options, slotted: true })

    results = entries.map((entry, slot) =>
      Object.fromEntries(Object.keys(entry).map((file) => [file, all[`${slot}/${file}`]])),
    )

    return results
  }

  const add = (entry) => {
    if (results !== undefined) throw new Error("oxlintBatch: cannot add files after findings have been read")

    const slot = entries.push(entry) - 1

    return () => run()[slot]
  }

  return {
    file: (source, file = "fixture.ts") => {
      const read = add({ [file]: source })

      return () => read()[file]
    },
    files: add,
  }
}

export const oxlintFindings = (source, file = "fixture.ts", options) =>
  oxlintFindingsOf({ [file]: source }, options)[file]
