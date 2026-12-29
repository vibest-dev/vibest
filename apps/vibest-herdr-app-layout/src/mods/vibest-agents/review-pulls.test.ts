import { NO_PULLS, type PullList } from "@vibest/state/pulls"
import { describe, expect, it } from "vitest"

import type { GitHubPlace } from "../../shared/github.ts"
import { ReviewPulls } from "./review-pulls.ts"
import type { ReviewSpawner } from "./review-work.ts"

const place: GitHubPlace = {
  on: null,
  cwd: "/repo",
  owners: [],
  repositories: [{ path: "/repo", name: "shop/web" }],
}

const makeCx = () => {
  const tasks: Promise<void>[] = []

  const cx: ReviewSpawner = {
    spawn(run) {
      tasks.push(run({ notify() {} }))
    },
  }

  return {
    cx,
    flush: async () => {
      await Promise.all(tasks.splice(0))
    },
  }
}

describe("ReviewPulls", () => {
  it("reads pull requests once per key, skips when null, and re-reads after leaving Overview", async () => {
    let calls = 0

    const pulls = new ReviewPulls(async (_place, known): Promise<PullList> => {
      calls++

      return {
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
      }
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
})
