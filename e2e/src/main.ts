import path from "node:path"

const userFileInvariantAfterEveryRun = [{ id: "I6", tier: "gate", covers: [] }]

if (process.argv.includes("--list")) {
  const { checks } = await import("./catalog.ts")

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

const { areas, checks } = await import("./catalog.ts")
const { runChecks } = await import("./runner/run.ts")
const { checkout } = await import("./world.ts")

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
