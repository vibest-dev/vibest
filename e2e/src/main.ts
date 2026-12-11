import path from "node:path"

import type { Check } from "./check.ts"
import { runChecks } from "./runner/run.ts"
import agents from "./scenarios/agents.ts"
import agy from "./scenarios/agy.ts"
import auth from "./scenarios/auth.ts"
import automation from "./scenarios/automation.ts"
import codemode from "./scenarios/codemode.ts"
import gaps from "./scenarios/coverage.ts"
import delivery from "./scenarios/delivery.ts"
import entrySession from "./scenarios/entry.ts"
import exits from "./scenarios/exits.ts"
import harness from "./scenarios/harness.ts"
import hcTerminals from "./scenarios/hc-terminals.ts"
import hc from "./scenarios/hc.ts"
import inbox from "./scenarios/inbox.ts"
import integration from "./scenarios/integration.ts"
import issueAttention from "./scenarios/issue-attention.ts"
import links from "./scenarios/links.ts"
import machinesHerdr from "./scenarios/machines-herdr.ts"
import machinesRepositories from "./scenarios/machines-repositories.ts"
import machinesSessions from "./scenarios/machines-sessions.ts"
import machinesStates from "./scenarios/machines-states.ts"
import machines from "./scenarios/machines.ts"
import opencode from "./scenarios/opencode.ts"
import plugins from "./scenarios/plugins.ts"
import project from "./scenarios/project.ts"
import restartEntry from "./scenarios/restart-entry.ts"
import restartHc from "./scenarios/restart-hc.ts"
import restart from "./scenarios/restart.ts"
import rex from "./scenarios/rex.ts"
import routing from "./scenarios/routing.ts"
import secrets from "./scenarios/secrets.ts"
import server from "./scenarios/server.ts"
import sessions from "./scenarios/sessions.ts"
import start from "./scenarios/start.ts"
import steer from "./scenarios/steer.ts"
import terminalStatus from "./scenarios/terminal-status.ts"
import update from "./scenarios/update.ts"
import { checkout } from "./world.ts"

const areas = {
  agents,
  agy,
  server,
  project: [...project, ...issueAttention],
  plugins,
  harness: [...harness, ...gaps.harness],
  integration,
  update: [...update, ...gaps.update],
  start,
  inbox,
  exits: [...exits, ...gaps.exits],
  restart: [...restart, ...restartEntry, ...restartHc],
  hc: [...hc, ...hcTerminals],
  rex,
  opencode,
  sessions,
  delivery: [...delivery, ...steer, ...links, ...gaps.delivery],
  routing,
  entry: entrySession,
  machines: [
    ...machines,
    ...machinesSessions,
    ...machinesRepositories,
    ...machinesStates,
    ...machinesHerdr,
    ...gaps.machines,
  ],
  "terminal-status": terminalStatus,
  auth,
  secrets,
  codemode: [...codemode, ...gaps.codemode],
  automation: [...automation, ...gaps.automation],
} satisfies Record<string, ReadonlyArray<Check>>

const checks = Object.entries(areas).flatMap(([area, list]) => list.map((check) => ({ area, check, id: check.id })))

const userFileInvariantAfterEveryRun = [{ id: "I6", tier: "gate", covers: [] }]

if (process.argv.includes("--list")) {
  console.log(
    JSON.stringify([
      ...checks.map((c) => ({ id: c.id, area: c.area, tier: c.check.tier ?? "gate", covers: c.check.covers ?? [] })),
      ...userFileInvariantAfterEveryRun,
    ]),
  )
  process.exit(0)
}

const args = process.argv.slice(2)
const strict = args.includes("--strict")
const noCache = args.includes("--no-cache")

const valueOf = (flag: string) => {
  const at = args.indexOf(flag)

  if (at === -1) return undefined
  const value = args[at + 1]
  args.splice(at, 2)

  return value ?? ""
}

const jobsText = valueOf("--jobs")
const jobs = jobsText === undefined ? undefined : Number(jobsText)

if (jobs !== undefined && !(Number.isInteger(jobs) && jobs > 0)) {
  console.error("--jobs takes a positive whole number")
  process.exit(1)
}

const tier = valueOf("--tier") ?? "gate"

if (!["gate", "agent", "all"].includes(tier)) {
  console.error("--tier is gate, agent or all")
  process.exit(1)
}

const elsewhere = (valueOf("--elsewhere") ?? "").split(",").filter(Boolean)

const shardMatch = /^(\d+)\/(\d+)$/.exec(valueOf("--shard") ?? "1/1")
const shard = shardMatch ? Number(shardMatch[1]) : NaN
const shards = shardMatch ? Number(shardMatch[2]) : NaN

if (!(Number.isInteger(shards) && Number.isInteger(shard) && shard >= 1 && shard <= shards)) {
  console.error("--shard takes i/n: the i-th of n parts of the selected checks, 1 <= i <= n")
  process.exit(1)
}

const only = args.filter((a) => a !== "--strict" && a !== "--no-cache")
const groupOf = (a: string, c: (typeof checks)[number]) => c.id.startsWith(`${a}-`)
const named = (a: string, c: (typeof checks)[number]) => c.id === a || (c.check.covers ?? []).includes(a)

const unknown = [...only, ...elsewhere].filter(
  (a) => !(a in areas) && !checks.some((c) => named(a, c) || groupOf(a, c)),
)

if (unknown.length) {
  console.error(`unknown ${unknown.join(", ")}; areas: ${Object.keys(areas).join(", ")}`)
  process.exit(1)
}

const inTier = (c: (typeof checks)[number]) => tier === "all" || (c.check.tier ?? "gate") === tier

const selected = checks
  .filter(
    (c) =>
      !elsewhere.includes(c.id) &&
      (only.length
        ? only.some((a) => named(a, c)) || ((only.includes(c.area) || only.some((a) => groupOf(a, c))) && inTier(c))
        : inTier(c)),
  )
  .filter((_, i) => i % shards === shard - 1)

for (const id of elsewhere) console.log(`NOT RUN ${id}: left out with --elsewhere`)

await runChecks({ selected, jobs, strict, noCache, evidenceRoot: path.join(checkout, "e2e/evidence") })
