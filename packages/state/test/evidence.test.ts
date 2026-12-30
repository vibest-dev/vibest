import { describe, expect, it } from "vitest"

import { extractEvidence } from "../src/evidence.ts"
import type { VibestIssue } from "../src/project-focus.ts"
import type { PullRow } from "../src/pulls.ts"

const HERE = "00000000-0000-4000-8000-000000000001"
const PROJECT = "prj_000000000001FixtureFixture"

const makeIssue = (n: number, artifacts: readonly string[]): VibestIssue => ({
  issueId: `iss_${String(n).padStart(12, "0")}FixtureFixture`,
  projectId: PROJECT,
  number: n,
  title: `Issue ${n}`,
  status: "in_progress",
  sessions: [],
  artifacts,
  createdAt: 1,
  updatedAt: 1,
})

const makePull = (number: number, title: string): PullRow => ({
  url: `https://github.com/me/shop/pull/${number}`,
  repository: "me/shop",
  number,
  title,
  state: "open",
  branch: `feat/${number}`,
  additions: 10,
  deletions: 2,
  updatedAt: 100,
  blockers: [],
  progress: [],
  agent: null,
})

describe("extractEvidence", () => {
  it("collects issue and text evidence ordered PRs -> documents -> pictures and deduplicated", () => {
    const i8 = makeIssue(8, [
      "artifacts/delivery/after.png",
      "artifacts/delivery/prices.md",
      "https://github.com/me/shop/pull/41",
    ])

    const pulls = [makePull(41, "Show real delivery prices"), makePull(42, "Read carrier price list")]

    const body =
      "See #41 and #42, `artifacts/delivery/prices.md`, ![cart](artifacts/delivery/before.png) and [notes](notes.md). Ignore #999."

    const found = extractEvidence(HERE, ["Can prices go live?", body], [i8], pulls)

    expect(found.map((item) => item.label)).toEqual([
      "#41 Show real delivery prices",
      "#42 Read carrier price list",
      "prices.md",
      "notes.md",
      "after.png",
      "before.png",
    ])
    expect(found[0]?.kind).toMatchObject({ kind: "pull", number: 41 })
    expect(found[1]?.kind).toMatchObject({ kind: "pull", number: 42 })
    expect(found[2]?.kind).toMatchObject({ kind: "document", artifact: true })
    expect(found[3]?.kind).toMatchObject({ kind: "document", artifact: false })
    expect(found[4]?.kind).toMatchObject({ kind: "picture", artifact: true })
    expect(found[5]?.kind).toMatchObject({ kind: "picture", artifact: true })
  })

  it("ignores unknown hashes and external web links", () => {
    const found = extractEvidence(HERE, ["Option #1 is [docs](https://example.com/guide.md) and #2."], [], [])

    expect(found).toEqual([])
  })

  it("finds paths and pulls between full-width marks and keeps Chinese in paths", () => {
    const pulls = [makePull(41, "Show real delivery prices"), makePull(42, "Read carrier price list")]

    const text =
      "要看的文件：artifacts/try/page.htm。样品的代码在（artifacts/plan.md）、【artifacts/设计/plan.md】、《artifacts/图/预览.png》和「artifacts/notes.txt」里；还有“https://github.com/me/shop/pull/41”，‘#42’！https://github.com/me/shop/pull/43？"

    const found = extractEvidence(HERE, [text], [], pulls)

    expect(found.map((item) => item.kind)).toEqual([
      { kind: "pull", url: "https://github.com/me/shop/pull/41", repository: "me/shop", number: 41 },
      { kind: "pull", url: "https://github.com/me/shop/pull/42", repository: "me/shop", number: 42 },
      { kind: "pull", url: "https://github.com/me/shop/pull/43", repository: "me/shop", number: 43 },
      { kind: "document", path: "try/page.htm", artifact: true },
      { kind: "document", path: "plan.md", artifact: true },
      { kind: "document", path: "设计/plan.md", artifact: true },
      { kind: "document", path: "notes.txt", artifact: true },
      { kind: "picture", path: "图/预览.png", artifact: true },
    ])
  })
})
