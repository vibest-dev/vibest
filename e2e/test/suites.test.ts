import { expect, test } from "bun:test"
import path from "node:path"

const main = path.join(import.meta.dirname, "../src/main.ts")
const workflow = path.join(import.meta.dirname, "../../.github/workflows/release.yml")
const ci = path.join(import.meta.dirname, "../../.github/workflows/ci.yml")

type Suite = { name: string; areas: string; shard?: string }

type Job = {
  steps: ReadonlyArray<{ run?: string }>
  strategy?: { matrix: { suite?: ReadonlyArray<Suite>; part?: ReadonlyArray<{ shard: string }> } }
}

const complete = (shards: ReadonlyArray<string | undefined>) => {
  const n = shards[0] === undefined ? 1 : Number(shards[0].split("/")[1])

  expect(shards.map((s) => s ?? "1/1").sort()).toEqual(Array.from({ length: n }, (_, i) => `${i + 1}/${n}`).sort())
}

type Workflow = { jobs: { e2e: Job; "e2e-npm": Job } }

const parse = async (file: string) => Bun.YAML.parse(await Bun.file(file).text()) as Workflow

test("the release workflow's e2e suites name every area exactly once, a sharded one in every part", async () => {
  const listed = JSON.parse(Bun.spawnSync(["bun", main, "--list"]).stdout.toString()) as Array<{ area?: string }>
  const areas = [...new Set(listed.flatMap((c) => (c.area ? [c.area] : [])))].sort()
  const r = await parse(workflow)
  const suites = Map.groupBy(r.jobs.e2e.strategy!.matrix.suite!, (s) => s.areas)

  for (const parts of suites.values()) complete(parts.map((s) => s.shard))
  complete(r.jobs["e2e-npm"].strategy!.matrix.part!.map((p) => p.shard))
  expect([...suites.keys()].flatMap((a) => a.split(" ")).sort()).toEqual(areas)
})

test("CI's e2e jobs run the release workflow's suites and npm parts", async () => {
  const [c, r] = [await parse(ci), await parse(workflow)]

  for (const job of ["e2e", "e2e-npm"] as const) expect(c.jobs[job].strategy).toEqual(r.jobs[job].strategy)
})

test("CI's e2e and e2e-npm jobs run the release workflow's verify commands, but for --no-cache", async () => {
  const verify = (job: Job) =>
    job.steps.flatMap((s) => (s.run?.includes("pnpm run verify") ? [s.run.replace(" --no-cache", "").trim()] : []))

  const [c, r] = [await parse(ci), await parse(workflow)]

  for (const job of ["e2e", "e2e-npm"] as const) {
    expect(verify(c.jobs[job])).toHaveLength(1)
    expect(verify(c.jobs[job])).toEqual(verify(r.jobs[job]))
  }
})

test("--shard refuses a value that is not exactly i/n with 1 <= i <= n", () => {
  const message = "--shard takes i/n: the i-th of n parts of the selected checks, 1 <= i <= n"

  for (const value of ["0/1", "2/1", "1/0", "1/2/3", "1./2", "1/2e1", "abc", "1", "1/", "/2"]) {
    const result = Bun.spawnSync(["bun", main, "--shard", value])

    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain(message)
  }
})
