import { expect, test } from "bun:test"
import path from "node:path"

const main = path.join(import.meta.dirname, "../src/main.ts")
const workflow = path.join(import.meta.dirname, "../../.github/workflows/release.yml")
const ci = path.join(import.meta.dirname, "../../.github/workflows/ci.yml")

type Suite = { name: string; areas: string }

type Job = { steps: ReadonlyArray<{ run?: string }>; strategy?: { matrix: { suite: ReadonlyArray<Suite> } } }

type Workflow = { jobs: { e2e: Job; "e2e-npm": Job } }

const parse = async (file: string) => Bun.YAML.parse(await Bun.file(file).text()) as Workflow

test("the release workflow's e2e suites name every area exactly once", async () => {
  const listed = JSON.parse(Bun.spawnSync(["bun", main, "--list"]).stdout.toString()) as Array<{ area?: string }>
  const areas = [...new Set(listed.flatMap((c) => (c.area ? [c.area] : [])))].sort()
  const named = (await parse(workflow)).jobs.e2e.strategy!.matrix.suite.flatMap((s) => s.areas.split(" ")).sort()

  expect(named).toEqual(areas)
})

test("CI's e2e jobs run the release workflow's suites", async () => {
  expect((await parse(ci)).jobs.e2e.strategy!.matrix.suite).toEqual(
    (await parse(workflow)).jobs.e2e.strategy!.matrix.suite,
  )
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
