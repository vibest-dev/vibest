import { sessionOf } from "@vibest/state/fakes/vibest-mock"
import { describe, expect, it } from "vitest"

import type { ReviewWorkSummary } from "../../shared/git-read.ts"
import { type ReviewSpawner, ReviewWork } from "./review-work.ts"

const summary = (branch: string, files: number): ReviewWorkSummary => ({
  branch,
  base: "main",
  totals: { files, add: files * 5, del: 1 },
})

const makeCx = () => {
  const tasks: Promise<void>[] = []
  let notified = 0

  const cx: ReviewSpawner = {
    spawn(run) {
      tasks.push(
        run({
          notify() {
            notified++
          },
        }),
      )
    },
  }

  return {
    cx,
    flush: async () => {
      await Promise.all(tasks.splice(0))
    },
    notified: () => notified,
  }
}

describe("ReviewWork", () => {
  it("reads each shown folder once per session stamp and re-reads only when the turn changes", async () => {
    const calls: string[] = []

    const work = new ReviewWork(async (cwd, on) => {
      calls.push(`${on ?? "local"}:${cwd}`)

      return summary("feat/cart", calls.length)
    })

    const first = sessionOf({ sessionId: "ses_1", directory: "/work/a", activeAt: 1000 })
    const { cx, flush } = makeCx()

    work.sync([first], () => null, cx)
    work.sync([first], () => null, cx)
    await flush()

    expect(calls).toEqual(["local:/work/a"])
    expect(work.said(first, null)?.totals.files).toBe(1)

    work.sync([first], () => null, cx)
    await flush()
    expect(calls).toEqual(["local:/work/a"])

    const next = sessionOf({ sessionId: "ses_1", directory: "/work/a", activeAt: 2000 })
    work.sync([next], () => null, cx)
    await flush()
    expect(calls).toEqual(["local:/work/a", "local:/work/a"])
    expect(work.said(next, null)?.totals.files).toBe(2)
  })
})
