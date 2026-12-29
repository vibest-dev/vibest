import { describe, expect, it } from "vitest"

import { issueOf, LOCAL, type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import type { PullRow } from "../src/pulls.ts"
import { agentPull, firstSentence, readyToReview, reviewPullsKey, sessionNeeds } from "../src/review.ts"
import { sessionKey, type SessionReply, type VibestSession } from "../src/vibest-model.ts"

const makeSession = (overrides: SessionFields = {}): VibestSession =>
  sessionOf({
    sessionId: "ses_1",
    projectId: "prj_1",
    environmentId: LOCAL,
    parentSessionId: null,
    title: "Checkout",
    agent: "general",
    harness: "pi",
    status: "idle",
    branch: "main",
    address: "t1",
    createdAt: 1000,
    activeAt: 2000,
    needs: "look",
    to: [],
    ...overrides,
  })

const makePull = (overrides: Partial<PullRow> = {}): PullRow => ({
  url: "https://github.com/shop/web/pull/12",
  repository: "shop/web",
  number: 12,
  title: "Add discounts",
  state: "open",
  branch: "feat/discounts",
  additions: 10,
  deletions: 2,
  updatedAt: 5000,
  blockers: [],
  progress: [],
  agent: null,
  ...overrides,
})

describe("firstSentence", () => {
  it("takes the first sentence while keeping file names and decimals intact", () => {
    expect(firstSentence("Updated v1.2 in src/cart.ts for checkout. Also refactored helpers.")).toBe(
      "Updated v1.2 in src/cart.ts for checkout.",
    )
    expect(firstSentence("\n  Done!…\nSecond line")).toBe("Done!")
    expect(firstSentence("完成了结账改造。接下来可以发布。")).toBe("完成了结账改造。")
    expect(firstSentence("   \n   ")).toBeNull()
  })
})

describe("readyToReview", () => {
  it("lists finished unlooked-at person-started agents newest first with folded helpers and remaining in-review issues", () => {
    const starter = makeSession({
      sessionId: "ses_top",
      title: "Add discounts",
      activeAt: 3000,
      execution: {
        executionId: 1,
        outcome: "completed",
        summary: "Added discount totals in cart.ts. Tests pass.",
        endedAt: 3000,
      },
    })

    const helper = makeSession({
      sessionId: "ses_kid",
      parentSessionId: "ses_top",
      title: "Write tests",
      createdAt: 1500,
      activeAt: 2500,
      needs: null,
      execution: {
        executionId: 2,
        outcome: "completed",
        summary: "Added 4 unit tests.",
        endedAt: 2500,
      },
    })

    const orphanHelper = makeSession({
      sessionId: "ses_orphan",
      parentSessionId: "ses_other",
      title: "Orphan",
      activeAt: 4000,
    })

    const failed = makeSession({
      sessionId: "ses_fail",
      title: "Broken",
      status: "error",
      needs: "look",
      execution: { executionId: 3, outcome: "failed", summary: "Crashed", endedAt: 3500 },
    })

    const linkedIssue = issueOf(10, "in_review", {
      title: "Discounts",
      sessions: [{ environmentId: LOCAL, sessionId: "ses_top" }],
      artifacts: ["artifacts/plan.md", "https://github.com/shop/web/pull/12"],
    })

    const lookedAtIssue = issueOf(11, "in_review", {
      title: "Already looked at",
      sessions: [{ environmentId: LOCAL, sessionId: "ses_seen" }],
    })

    const soloIssue = issueOf(12, "in_review", {
      title: "Solo review",
      updatedAt: 5000,
      artifacts: ["https://github.com/shop/web/pull/15"],
    })

    const seen = makeSession({ sessionId: "ses_seen", title: "Seen", activeAt: 2800 })
    const marked = new Set([sessionKey(seen.session)])

    const ready = readyToReview(
      [starter, helper, orphanHelper, failed, seen],
      [linkedIssue, lookedAtIssue, soloIssue],
      [],
      (s) => marked.has(sessionKey(s.session)),
    )

    expect(sessionNeeds(failed)).toBe("answer")
    expect(ready.agents.map((a) => a.session.session.sessionId)).toEqual(["ses_top"])
    expect(ready.agents[0]!.reply).toBe("Added discount totals in cart.ts.")
    expect(ready.agents[0]!.documents.map((d) => d.path)).toEqual(["plan.md"])
    expect(ready.agents[0]!.children.map((c) => [c.session.session.sessionId, c.reply])).toEqual([
      ["ses_kid", "Added 4 unit tests."],
    ])
    expect(ready.issues.map((i) => i.number)).toEqual([12])
    expect(reviewPullsKey("proj", ready)).toContain("https://github.com/shop/web/pull/12")
    expect(reviewPullsKey("proj", ready)).toContain("https://github.com/shop/web/pull/15")
  })

  it("falls back to the last session reply when execution summary is empty", () => {
    const starter = makeSession({ sessionId: "ses_reply", title: "Docs" })

    const replies: SessionReply[] = [
      {
        environmentId: LOCAL,
        sessionId: "ses_reply",
        reply: { id: "r1", created: 10, reply: "Updated README.md with examples. Ready to merge." },
      },
    ]

    const ready = readyToReview([starter], [], replies, () => false)
    expect(ready.agents[0]!.reply).toBe("Updated README.md with examples.")
    expect(reviewPullsKey("proj", ready)).toBeNull()
  })
})

describe("agentPull", () => {
  it("prefers the PR on the agent's non-base branch over linked issue PRs", () => {
    const branchPr = makePull({ number: 20, branch: "feat/discounts", url: "https://github.com/shop/web/pull/20" })
    const issuePr = makePull({ number: 12, branch: "old", url: "https://github.com/shop/web/pull/12", state: "merged" })
    const issue = issueOf(1, "in_review", { artifacts: [issuePr.url] })

    expect(agentPull("main", "feat/discounts", "main", [issue], [issuePr, branchPr])?.number).toBe(20)
    expect(agentPull("main", "main", "main", [issue], [issuePr, branchPr])?.number).toBe(12)
  })
})
