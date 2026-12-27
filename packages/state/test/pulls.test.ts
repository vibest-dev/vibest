import { describe, expect, it } from "vitest"

import { githubRepositories, type PullState } from "../src/github-pull.ts"
import {
  countsDropped,
  detailQuery,
  keepAvailable,
  listQuery,
  pullAgents,
  pullDetail,
  type PullFilter,
  pullGroups,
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

const noPulls: (typeof pull)[] = []

const listing = {
  open: {
    totalCount: 2,
    nodes: [
      pull,
      {
        ...pull,
        number: 13,
        isDraft: true,
        headRefName: "draft",
        mergeable: "MERGEABLE",
        reviewDecision: null,
        commits: { nodes: [] },
      },
    ],
  },
  merged: {
    totalCount: 640,
    nodes: [{ ...pull, number: 8, state: "MERGED", updatedAt: "2026-02-04T12:00:00Z", headRefName: "old" }],
  },
  closed: { totalCount: 0, nodes: noPulls },
}

const json = JSON.stringify({ data: { r0: listing } })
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

  it("asks GitHub for open, merged and closed pull requests of every repository in one query", () => {
    const query = listQuery(["shop/web", "shop/api"])

    expect(query).toContain('r0: repository(owner: "shop", name: "web")')
    expect(query).toContain('r1: repository(owner: "shop", name: "api")')
    expect(query.match(/pullRequests\(/g)).toHaveLength(6)
  })

  it("names an agent on a branch only when one session works on it", () => {
    const worktrees = parseWorktrees(trees)

    const agent = (sessionId: string) => {
      const known = [...owners, { sessionId, directory: "/sessions/42", title: "Fix cart totals" }]

      return pullRows(json, [{ name: "shop/web", worktrees }], known).rows[0]?.agent
    }

    expect(agent("ses_cart")).toBe("Fix cart totals")
    expect(agent("ses_other")).toBeNull()
  })

  it("reads state, line counts, blockers and the agent working on the head branch", () => {
    const { rows, totals } = pullRows(json, [{ name: "shop/web", worktrees: parseWorktrees(trees) }], owners)

    expect(totals.merged).toEqual({ loaded: 1, total: 640 })

    expect(rows.map((r) => [r.number, r.state])).toEqual([
      [12, "open"],
      [13, "draft"],
      [8, "merged"],
    ])
    expect(rows[0]).toMatchObject({
      url: pull.url,
      additions: 13,
      deletions: 5,
      blockers: ["checks", "conflicts", "changes"],
      agent: "Fix cart totals",
    })
    expect(rows[1]).toMatchObject({ blockers: [], agent: null })
    expect(pullAgents(rows)).toEqual(["Fix cart totals"])
  })

  it("says how far the checks and the review of an open pull request are", () => {
    const at = (state: string, checks: string, reviewDecision: string | null) => ({
      ...pull,
      state,
      reviewDecision,
      commits: { nodes: [{ commit: { statusCheckRollup: { state: checks } } }] },
    })

    const open = [
      at("OPEN", "SUCCESS", "APPROVED"),
      at("OPEN", "PENDING", "REVIEW_REQUIRED"),
      at("OPEN", "FAILURE", null),
    ]

    const merged = [at("MERGED", "SUCCESS", "APPROVED")]
    const none = { totalCount: 0, nodes: noPulls }
    const reply = { open: { totalCount: 3, nodes: open }, merged: { totalCount: 1, nodes: merged }, closed: none }
    const { rows } = pullRows(JSON.stringify({ data: { r0: reply } }), repos, [])

    expect(rows.map((row) => row.progress)).toEqual([
      ["checksPassed", "approved"],
      ["checksRunning", "notReviewed"],
      [],
      [],
    ])
  })

  it("surfaces a GitHub error instead of an empty list", () => {
    expect(() => pullRows(JSON.stringify({ data: null, errors: [{ message: "Bad" }] }), repos, [])).toThrow("Bad")
  })

  const list = pullRows(json, repos, [])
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
    expect(numbers({ blockers: new Set(["conflicts"]) })).toEqual([12, 8])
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
