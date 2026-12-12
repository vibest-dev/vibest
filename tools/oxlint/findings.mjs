import childProcess from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import url from "node:url"

import { Predicate } from "effect"

export const root = url.fileURLToPath(new URL("../..", import.meta.url))

const configAt = (dir, rules = {}) => {
  const config = JSON.parse(fs.readFileSync(path.join(root, ".oxlintrc.json"), "utf8"))
  config.rules = { ...config.rules, ...rules }
  const absolute = (specifier) => path.join(root, specifier)
  config.jsPlugins = config.jsPlugins.map((plugin) =>
    Predicate.isString(plugin) ? absolute(plugin) : { ...plugin, specifier: absolute(plugin.specifier) },
  )
  const file = path.join(dir, "oxlintrc.json")
  fs.writeFileSync(file, JSON.stringify(config))

  return file
}

export const isAntiSlop = (code) => code.startsWith("anti-slop")

export const oxlintFindingsOf = (files, { scoped = false, rules, keep = (code) => !isAntiSlop(code) } = {}) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vibest-oxlint-")))

  try {
    for (const [file, source] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), source)
    }

    const run = childProcess.spawnSync(
      path.join(root, "node_modules/.bin/oxlint"),
      ["-c", scoped || rules ? configAt(dir, rules) : path.join(root, ".oxlintrc.json"), "-f", "json", dir],
      { encoding: "utf8" },
    )

    const findings = Object.fromEntries(Object.keys(files).map((file) => [file, []]))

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

export const oxlintFindings = (source, file = "fixture.ts", options) =>
  oxlintFindingsOf({ [file]: source }, options)[file]
