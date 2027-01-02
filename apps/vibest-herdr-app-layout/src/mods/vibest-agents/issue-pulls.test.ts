import { Issue } from "@vibest/schema/issue"
import { issueParts } from "@vibest/state/issues"
import type { VibestIssue } from "@vibest/state/project-focus"
import { NO_PULLS, type PullList } from "@vibest/state/pulls"
import { describe, expect, it } from "vitest"

import type { GitHubPlace } from "../../shared/github.ts"
import { IssuePulls, pullsDemand, type PullsSpawner } from "./issue-pulls.ts"

const place: GitHubPlace = {
  on: null,
  cwd: "/repo",
  owners: [],
  repositories: [{ path: "/repo", name: "shop/web" }],
}

const linkedIssue: VibestIssue = {
  issueId: Issue.ID.make("iss_000000000001IssueIssueIssu"),
  projectId: "prj_1",
  number: 1,
  title: "Ship it",
  status: "in_review",
  createdAt: 1,
  updatedAt: 2,
  sessions: [],
  artifacts: ["https://github.com/shop/web/pull/7"],
}

const plainIssue: VibestIssue = {
  ...linkedIssue,
  issueId: Issue.ID.make("iss_000000000002IssueIssueIssu"),
  number: 2,
  artifacts: [],
}

const sampleList = (known: PullList): PullList => ({
  ...known,
  rows: [
    {
      url: "https://github.com/shop/web/pull/7",
      repository: "shop/web",
      number: 7,
      title: "Ship it",
      state: "open",
      branch: "feat/ship",
      additions: 4,
      deletions: 1,
      updatedAt: 1000,
      blockers: [],
      progress: [],
      agent: null,
    },
  ],
})

const makeCx = (onNotify: () => void = () => {}) => {
  const tasks: Promise<void>[] = []

  const cx: PullsSpawner = {
    spawn(run) {
      tasks.push(run({ notify: onNotify }))
    },
  }

  return {
    cx,
    flush: async () => {
      while (tasks.length > 0) {
        const batch = tasks.splice(0)
        await Promise.all(batch)
      }
    },
  }
}

describe("IssuePulls", () => {
  it("names the pull request of an issue opened from Attention", async () => {
    const pulls = new IssuePulls(async (_place, known) => sampleList(known))
    const { cx, flush } = makeCx()

    const demand = pullsDemand({
      showingIssues: false,
      showingAttention: true,
      projectKey: "p1",
      activeIssue: null,
      issues: [linkedIssue],
      bundleLoadedAt: 100,
    })

    pulls.follow("p1", demand, place, cx)
    await flush()

    const parts = issueParts(linkedIssue, {
      live: new Map(),
      past: new Map(),
      headings: new Map(),
      pulls: pulls.rows("p1"),
    })

    expect(parts.pulls[0]?.known).toMatchObject({ title: "Ship it", state: "open" })
  })

  it("reads pull requests once per key, skips when null, and re-reads after leaving", async () => {
    let calls = 0

    const pulls = new IssuePulls(async (_place, known): Promise<PullList> => {
      calls++

      return sampleList(known)
    })

    const { cx, flush } = makeCx()

    pulls.syncOnce("p1", null, place, cx)
    await flush()
    expect(calls).toBe(0)

    pulls.syncOnce("p1", "k1", place, cx)
    pulls.syncOnce("p1", "k1", place, cx)
    await flush()
    expect(calls).toBe(1)
    expect(pulls.rows("p1").map((row) => row.number)).toEqual([7])

    pulls.syncOnce("p1", "k1", place, cx)
    await flush()
    expect(calls).toBe(1)

    pulls.leave("p1")
    pulls.syncOnce("p1", "k1", place, cx)
    await flush()
    expect(calls).toBe(2)
    expect(NO_PULLS.rows).toEqual([])
  })

  it("skips full Issues list and reads an opened linked issue once across partial and final redraws", async () => {
    let calls = 0
    let redraws = 0

    let showingIssues = true
    let activeIssue: VibestIssue | null = null

    const pulls = new IssuePulls(async (_place, known, show): Promise<PullList> => {
      calls++
      const list = sampleList(known)
      show({ ...known, rows: list.rows.slice(0, 1) })

      return list
    })

    const render = (): void => {
      redraws++

      const demand = pullsDemand({
        showingIssues,
        showingAttention: false,
        projectKey: "p1",
        activeIssue,
        issues: [linkedIssue],
        bundleLoadedAt: 100,
      })

      pulls.follow("p1", demand, demand ? place : null, cx)
    }

    const { cx, flush } = makeCx(() => render())

    render()
    await flush()
    expect(calls).toBe(0)

    activeIssue = plainIssue
    render()
    await flush()
    expect(calls).toBe(0)

    activeIssue = linkedIssue
    render()
    await flush()
    render()
    render()
    await flush()
    expect(calls).toBe(1)
    expect(redraws).toBeGreaterThanOrEqual(5)
    expect(pulls.rows("p1").map((row) => row.number)).toEqual([7])

    activeIssue = null
    render()
    activeIssue = linkedIssue
    render()
    await flush()
    expect(calls).toBe(2)
  })
})
