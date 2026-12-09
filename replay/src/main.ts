import path from "node:path"

import { runChecks } from "../../e2e/src/runner/run.ts"
import teams from "./teams.ts"

const args = process.argv.slice(2)
const at = args.indexOf("--jobs")
const jobs = at === -1 ? undefined : Number(args.splice(at, 2)[1])

if (jobs !== undefined && !(Number.isInteger(jobs) && jobs > 0)) {
  console.error("--jobs takes a positive whole number")
  process.exit(1)
}

const unknown = args.filter((id) => !teams.some((c) => c.id === id))

if (unknown.length) {
  console.error(`unknown ${unknown.join(", ")}; checks: ${teams.map((c) => c.id).join(", ")}`)
  process.exit(1)
}

const selected = teams
  .filter((c) => args.length === 0 || args.includes(c.id))
  .map((check) => ({ area: "replay", check, id: check.id }))

await runChecks({
  selected,
  jobs,
  strict: true,
  noCache: true,
  evidenceRoot: path.join(import.meta.dirname, "..", "evidence"),
})
