import { describe, expect, it } from "vitest"

import { githubRepositories, type PullState } from "../src/github-pull.ts"
import {
  countsDropped,
  detailQuery,
  keepAvailable,
  listQuery,
  NO_PULLS,
  pullAgents,
  pullDetail,
  type PullFilter,
  pullGroups,
  type PullList,
  pullRows,
  searchedNote,
  toggleFold,
} from "../src/pulls.ts"
import { parseWorktrees } from "../src/worktrees.ts"

const trees = `worktree /repo
HEAD 1111111
branch refs/heads/main

worktree /sessions/42
HEAD 2222222
branch refs/heads/fix/cart
`

const owners = [{ sessionId: "ses_cart", directory: "/sessions/42/", title: "Fix cart totals" }]

const pull = {
  number: 12,
  title: "Include discounts",
  url: "https://github.com/Shop/web/pull/12",
  state: "OPEN",
  isDraft: false,
  additions: 13,
  deletions: 5,
  updatedAt: "2026-02-03T12:00:00Z",
  headRefName: "fix/cart",
  mergeable: "CONFLICTING",
  reviewDecision: "CHANGES_REQUESTED",
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
}

const at = (number: number) => ({ number, url: `https://github.com/Shop/web/pull/${number}` })

const replied = <T>(totalCount: number, nodes: readonly T[]) =>
  JSON.stringify({ data: { r0: { pullRequests: { totalCount, nodes } } } })

const draft = {
  ...pull,
  ...at(13),
  isDraft: true,
  headRefName: "draft",
  mergeable: "MERGEABLE",
  reviewDecision: null as null,
  commits: { nodes: [] as const },
}

const old = { ...pull, ...at(8), state: "MERGED", updatedAt: "2026-02-04T12:00:00Z", headRefName: "old" }
const openReply = replied(2, [pull, draft])
const mergedReply = replied(640, [old])
const repos = [{ name: "shop/web", worktrees: [] as const }]

describe("pull request list", () => {
  it("is shown only for repositories GitHub identifies", () => {
    expect(
      githubRepositories([
        { path: "/repo", identity: "github.com/shop/web" },
        { path: "/lab", identity: "gitlab.com/shop/lab" },
        { path: "/local", identity: null },
      ]),
    ).toEqual([{ path: "/repo", name: "shop/web" }])
  })

  it("asks GitHub for the pull requests of one state of every repository in one query", () => {
    const query = listQuery(["shop/web", "shop/api"], "merged")

    expect(query).toContain('r0: repository(owner: "shop", name: "web")')
    expect(query).toContain('r1: repository(owner: "shop", name: "api")')
    expect(query.match(/pullRequests\(first: 100, states: MERGED,/g)).toHaveLength(2)
    expect(query).not.toMatch(/mergeable|statusCheckRollup/)
    expect(listQuery(["shop/web"], "open")).toMatch(/mergeable .*statusCheckRollup/)
  })

  it("names an agent on a branch only when one session works on it", () => {
    const worktrees = parseWorktrees(trees)

    const agent = (sessionId: string) => {
      const known = [...owners, { sessionId, directory: "/sessions/42", title: "Fix cart totals" }]

      return pullRows(openReply, [{ name: "shop/web", worktrees }], known, "open", NO_PULLS).rows[0]?.agent
    }

    expect(agent("ses_cart")).toBe("Fix cart totals")
    expect(agent("ses_other")).toBeNull()
  })

  it("reads state, line counts, blockers and the agent working on the head branch", () => {
    const worked = [{ name: "shop/web", worktrees: parseWorktrees(trees) }]
    const open = pullRows(openReply, worked, owners, "open", NO_PULLS)
    const { rows, totals } = pullRows(mergedReply, worked, owners, "merged", open)

    expect(totals.merged).toEqual({ loaded: 1, total: 640 })

    expect(rows.map((r) => [r.number, r.state])).toEqual([
      [12, "open"],
      [13, "draft"],
      [8, "merged"],
    ])
    expect(rows[0]).toMatchObject({
      url: pull.url,
      branch: "fix/cart",
      additions: 13,
      deletions: 5,
      blockers: ["checks", "conflicts", "changes"],
      agent: "Fix cart totals",
    })
    expect(rows[1]).toMatchObject({ blockers: [], agent: null })
    expect(pullAgents(rows)).toEqual(["Fix cart totals"])
  })

  it("says how far the checks and the review of an open pull request are", () => {
    const checked = (state: string, checks: string, reviewDecision: string | null) => ({
      ...pull,
      state,
      reviewDecision,
      commits: { nodes: [{ commit: { statusCheckRollup: { state: checks } } }] },
    })

    const open = [
      checked("OPEN", "SUCCESS", "APPROVED"),
      checked("OPEN", "PENDING", "REVIEW_REQUIRED"),
      checked("OPEN", "FAILURE", null),
    ]

    const merged = [checked("MERGED", "SUCCESS", "APPROVED")]
    const progress = (list: PullList) => list.rows.map((row) => row.progress)

    expect(progress(pullRows(replied(3, open), repos, [], "open", NO_PULLS))).toEqual([
      ["checksPassed", "approved"],
      ["checksRunning", "notReviewed"],
      [],
    ])
    expect(progress(pullRows(replied(1, merged), repos, [], "merged", NO_PULLS))).toEqual([[]])
  })

  it("surfaces a GitHub error instead of an empty list", () => {
    const refused = JSON.stringify({ data: null, errors: [{ message: "Bad" }] })

    expect(() => pullRows(refused, repos, [], "open", NO_PULLS)).toThrow("Bad")
  })

  const open = pullRows(openReply, repos, [], "open", NO_PULLS)
  const list = pullRows(mergedReply, repos, [], "merged", open)

  it("replaces the pull requests of one state and shows one that was merged since only once", () => {
    const now = pullRows(replied(641, [{ ...pull, state: "MERGED" }, old]), repos, [], "merged", list)

    expect(now.rows.map((row) => [row.number, row.state])).toEqual([
      [13, "draft"],
      [12, "merged"],
      [8, "merged"],
    ])
    expect(now.totals).toMatchObject({ open: { total: 2 }, merged: { loaded: 2, total: 641 } })
  })

  const none: PullFilter = { query: "", states: new Set(), blockers: new Set(), agents: new Set() }
  const unfolded = { expanded: new Set<PullState>(), search: new Set<PullState>() }

  it("groups Open, Draft, Merged, Closed, skips empty groups and folds them until opened", () => {
    const groups = pullGroups(list, none, { ...unfolded, expanded: new Set(["merged"]) })

    expect(groups.map((g) => [g.state, g.count, g.folded])).toEqual([
      ["open", "1", true],
      ["draft", "1", true],
      ["merged", "1 of 640", false],
    ])
  })

  it("says when a search only covered the newest pull requests GitHub returned", () => {
    expect(searchedNote(list.totals)).toBe("Only the newest 1 merged pull requests were searched.")
    expect(pullGroups(list, { ...none, query: "discounts" }, unfolded).at(-1)?.count).toBe("1")
  })

  it("filters by search, status, blocker and agent", () => {
    const numbers = (filter: Partial<PullFilter>) =>
      pullGroups(list, { ...none, ...filter }, unfolded).flatMap((g) => g.rows.map((r) => r.number))

    expect(numbers({ query: "#1" })).toEqual([12, 13])
    expect(numbers({ query: "DISCOUNTS" })).toEqual([12, 13, 8])
    expect(numbers({ states: new Set(["draft"]) })).toEqual([13])
    expect(numbers({ blockers: new Set(["conflicts"]) })).toEqual([12])
    expect(numbers({ agents: new Set(["Nobody"]) })).toEqual([])
  })

  it("keeps search folds apart from the normal folds", () => {
    const folds = { expanded: new Set<PullState>(["merged"]), search: new Set<PullState>() }
    const folded = (query: string) => pullGroups(list, { ...none, query }, folds).map((g) => g.folded)

    expect(folded("discounts")).toEqual([false, false, false])
    toggleFold(folds, true, "open")
    expect(folded("discounts")).toEqual([true, false, false])
    expect(folded("")).toEqual([true, true, false])
    toggleFold(folds, false, "open")
    expect(folded("")).toEqual([false, true, false])
    expect(folds.search).toEqual(new Set(["open"]))
  })

  it("drops a selected agent that no longer has a pull request", () => {
    const agents = new Set(["Fix cart totals", "Gone"])

    keepAvailable(agents, ["Fix cart totals"])
    expect(agents).toEqual(new Set(["Fix cart totals"]))
  })
})

describe("pull request page", () => {
  const detail = {
    number: 25,
    title: "Draw the tab close control as an icon",
    url: "https://github.com/shop/web/pull/25",
    state: "MERGED",
    isDraft: false,
    body: "The close control is an icon.",
    author: { login: "sam" },
    headRefName: "tab-close",
    baseRefName: "main",
    additions: 137,
    deletions: 31,
    files: { totalCount: 240, nodes: [{ path: "app/view.go", additions: 35, deletions: 26 }] },
    commits: {
      totalCount: 1,
      nodes: [
        {
          commit: {
            abbreviatedOid: "abc1234",
            messageHeadline: "Draw the icon",
            committedDate: "2026-02-01T00:00:00Z",
            author: { name: "Sam" },
          },
        },
      ],
    },
    tip: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: {
                totalCount: 3,
                nodes: [
                  { __typename: "CheckRun", name: "test", conclusion: "SUCCESS" },
                  { __typename: "CheckRun", name: "lint", conclusion: null },
                  { __typename: "StatusContext", context: "ci/e2e", state: "FAILURE" },
                ],
              },
            },
          },
        },
      ],
    },
    reviews: {
      totalCount: 1,
      nodes: [{ author: { login: "kim" }, state: "APPROVED", body: "", submittedAt: "2026-02-02T00:00:00Z" }],
    },
  }

  it("drops as many counts from its tabs as the panel is too narrow for", () => {
    expect(countsDropped(500, 480, [20, 30])).toBe(0)
    expect(countsDropped(450, 480, [20, 30])).toBe(2)
    expect(countsDropped(460, 480, [20, 30])).toBe(1)
    expect(countsDropped(100, 480, [20, 30])).toBe(2)
  })

  it("reads description, files, commits, checks and reviews", () => {
    const page = pullDetail(JSON.stringify({ data: { r0: { pullRequest: detail } } }))

    expect(page).toMatchObject({
      state: "merged",
      author: "sam",
      head: "tab-close",
      base: "main",
      files: [{ path: "app/view.go", additions: 35, deletions: 26 }],
      commitCount: 1,
      commits: [{ oid: "abc1234", headline: "Draw the icon", author: "Sam" }],
      checks: [
        { name: "test", state: "pass" },
        { name: "lint", state: "pending" },
        { name: "ci/e2e", state: "fail" },
      ],
      passed: 1,
      fileCount: 240,
      checkCount: 3,
      reviewCount: 1,
      reviews: [{ author: "kim", state: "Approved" }],
    })
    expect(detailQuery("shop/web", 25)).toContain("pullRequest(number: 25)")
    expect(() => pullDetail(JSON.stringify({ data: { r0: { pullRequest: null } } }))).toThrow("not found")
  })
})
