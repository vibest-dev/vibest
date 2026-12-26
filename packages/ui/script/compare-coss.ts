import childProcess from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import util from "node:util"

import { compare, cossValues, takeOver, type Difference } from "./coss.ts"
import { frontMatter } from "./design.ts"

const { values, positionals } = util.parseArgs({
  allowPositionals: true,
  options: { at: { type: "string", default: "HEAD" }, write: { type: "boolean", default: false } },
})

const [clone] = positionals

if (clone === undefined) {
  console.error("Usage: pnpm --filter @vibest/ui coss <clone of cosscom/ui> [--at <revision>] [--write]")
  process.exit(2)
}

const from = path.resolve(process.env.INIT_CWD ?? "", clone)
const file = path.join(import.meta.dirname, "../../../DESIGN.md")
const tailwind = fs.readFileSync(path.join(import.meta.dirname, "../node_modules/tailwindcss/theme.css"), "utf8")
const design = fs.readFileSync(file, "utf8")

const git = (...args: string[]) => childProcess.execFileSync("git", ["-C", from, ...args], { encoding: "utf8" })

const at = (revision: string) => {
  const files = new Set(git("ls-tree", "-r", "--name-only", revision, "packages/ui/src").split("\n"))

  return cossValues((name) => (files.has(name) ? git("show", `${revision}:${name}`) : ""), tailwind)
}

const was = String(frontMatter(design).get("coss"))
const now = git("rev-parse", `${values.at}^{commit}`).trim()
const found = compare(design, at(was), at(now))

const line = ({ token, was: before, now: after }: Difference) => `${token.name}: ${before} -> ${after}`

const lists = [
  ["Followed, and changed in coss ui:", found.changed.map(line)],
  ["Different on purpose, and changed in coss ui:", found.differing.map(line)],
  ["New in coss ui:", found.added],
  ["No longer in coss ui:", found.removed],
] as const

for (const [title, lines] of lists) {
  if (lines.length > 0) console.log([title, ...lines.map((text) => `  ${text}`)].join("\n"))
}

if (lists.every(([, lines]) => lines.length === 0)) console.log(`Nothing to change at ${now}.`)

if (values.write) {
  fs.writeFileSync(file, takeOver(design, found, now))
  await import("./write-design.ts")
  console.log("Written to DESIGN.md and to the files made from it.")
}
