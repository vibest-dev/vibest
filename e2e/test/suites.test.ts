import { expect, test } from "bun:test"
import path from "node:path"

const main = path.join(import.meta.dirname, "../src/main.ts")
const workflow = path.join(import.meta.dirname, "../../.github/workflows/e2e.yml")
const release = path.join(import.meta.dirname, "../../.github/workflows/release.yml")
const ci = path.join(import.meta.dirname, "../../.github/workflows/ci.yml")

type Part = { name: string; leg: string; areas?: string; shard?: string }

type Job = {
  strategy?: { matrix: { include?: ReadonlyArray<Part> } }
}

const complete = (shards: ReadonlyArray<string | undefined>) => {
  const n = shards[0] === undefined ? 1 : Number(shards[0].split("/")[1])

  expect(shards.map((s) => s ?? "1/1").sort()).toEqual(Array.from({ length: n }, (_, i) => `${i + 1}/${n}`).sort())
}

type Workflow = { jobs: { e2e: Job } }

const parse = async (file: string) => Bun.YAML.parse(await Bun.file(file).text()) as Workflow

test("the e2e workflow's suites name every area exactly once, a sharded one in every part", async () => {
  const listed = JSON.parse(Bun.spawnSync(["bun", main, "--list"]).stdout.toString()) as Array<{ area?: string }>
  const areas = [...new Set(listed.flatMap((c) => (c.area ? [c.area] : [])))].sort()
  const include = (await parse(workflow)).jobs.e2e.strategy!.matrix.include!
  const curl = include.filter((part) => part.leg === "curl")
  const npm = include.filter((part) => part.leg === "npm")
  const suites = Map.groupBy(curl, (part) => part.areas ?? "")

  for (const parts of suites.values()) complete(parts.map((part) => part.shard))
  complete(npm.map((part) => part.shard))
  expect(include.flatMap((part) => (part.leg === "curl" || part.leg === "npm" ? [] : [part.leg]))).toEqual([])
  expect(npm.every((part) => part.areas === undefined)).toBe(true)
  expect(
    [...suites.keys()]
      .flatMap((areas) => areas.split(" "))
      .filter(Boolean)
      .sort(),
  ).toEqual(areas)
})

test("Release and CI, started by hand, run that workflow", async () => {
  const gate = async (file: string) => {
    const parsed = (await Bun.YAML.parse(await Bun.file(file).text())) as {
      jobs: Record<string, { uses?: string; with?: { "release-gate"?: boolean; artifact?: string } }>
    }

    return Object.values(parsed.jobs).flatMap((job) =>
      job.uses === "./.github/workflows/e2e.yml" ? [[job.with?.["release-gate"], job.with?.artifact]] : [],
    )
  }

  expect(await gate(release)).toEqual([[true, "e2e-linux"]])
  expect(await gate(ci)).toEqual([[false, "cli-build"]])
})

test("--shard refuses a value that is not exactly i/n with 1 <= i <= n", () => {
  const message = "--shard takes i/n: the i-th of n parts of the selected checks, 1 <= i <= n"

  for (const value of ["0/1", "2/1", "1/0", "1/2/3", "1./2", "1/2e1", "abc", "1", "1/", "/2"]) {
    const result = Bun.spawnSync(["bun", main, "--shard", value])

    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain(message)
  }
})
