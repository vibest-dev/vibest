import type { exec } from "herdr"
import { describe, expect, it } from "vitest"

import { parseWorktrees, type Place } from "../../shared/worktrees.ts"
import { GitHub } from "./github.ts"
import { focusedTree, pullLinks, pullLists, pullQuery, type PullRepository, RetainedOwners } from "./prs-data.ts"

const trees = `worktree /repo
HEAD 1111111
branch refs/heads/main

worktree /sessions/42
HEAD 2222222
branch refs/heads/fix/cart
`

const worktrees = parseWorktrees(trees)
const branch = "fix/cart"
const owners = [{ directory: "/sessions/42/", title: "Fix cart totals" }]

const pull = {
  number: 12,
  title: "Include discounts",
  author: { login: "sam" },
  headRepository: { nameWithOwner: "shop/Web" },
  headRefName: branch,
  headRefOid: "3333333",
  baseRefName: "main",
  state: "OPEN",
  isDraft: true,
  mergeable: "CONFLICTING",
  reviewDecision: "CHANGES_REQUESTED",
  additions: 13,
  deletions: 5,
  updatedAt: "2026-02-03T12:23:00Z",
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
} satisfies PullRepository["current"]

const repo: PullRepository = { name: "Shop/web", worktrees, focused: worktrees[1], current: pull }

const listing = {
  open: { totalCount: 1, nodes: [pull] },
  merged: {
    nodes: [
      {
        ...pull,
        number: 8,
        state: "MERGED",
        mergedAt: "2026-02-01T12:00:00Z",
        headRefName: "feature",
        commits: { nodes: [] as const },
      },
    ],
  },
  checks: { commits: pull.commits },
}

const json = JSON.stringify({ data: { repo0: listing } })

describe("project pull requests", () => {
  it("uses the focused worktree, including a repository below the session directory", () => {
    expect(focusedTree(worktrees, "/sessions/42").branch).toBe(branch)
    expect(
      focusedTree(
        [
          { ...worktrees[0], path: "/repo/web" },
          { ...worktrees[1], path: "/sessions/42/web" },
        ],
        "/sessions/42",
      ).branch,
    ).toBe(branch)
    expect(focusedTree(worktrees, "/repo").branch).toBe("main")
  })

  it("matches the head, its session, the single checks rollup and only issue URLs in this repo", () => {
    const [list] = pullLists(json, [repo], owners)

    const links = pullLinks([
      { number: 34, artifacts: ["https://github.com/shop/Web/pull/12/files", "artifacts/plan.md"] },
      { number: 45, artifacts: ["https://github.com/shop/api/pull/12"] },
    ])

    expect(list.current).toEqual(list.open[0])
    expect(list.current).toMatchObject({
      url: "https://github.com/Shop/web/pull/12",
      session: "Fix cart totals",
      checks: "FAILURE",
      isDraft: true,
      mergeable: "CONFLICTING",
      reviewDecision: "CHANGES_REQUESTED",
    })
    expect(links.get(list.current.key)).toBe(34)
    expect(list.merged[0].checks).toBeNull()
    expect(list.merged[0].session).toBeUndefined()
  })

  it("keeps fork PRs in the list without claiming the local main branch or its session", () => {
    const fork = { ...pull, headRepository: { nameWithOwner: "sam/web" }, headRefName: "main" }
    const data = { repo0: { ...listing, open: { nodes: [fork], totalCount: 1 } } }
    const main: PullRepository = { ...repo, focused: worktrees[0], current: null }
    const [list] = pullLists(JSON.stringify({ data }), [main], [{ directory: "/repo", title: "Local" }])

    expect(list.current).toBeNull()
    expect(list.open[0].number).toBe(fork.number)
    expect(list.open[0].session).toBeUndefined()
  })

  it("gives the other worktree chip to the matching fork commit, not the same-name base PR", () => {
    const fork = { ...pull, number: 30, headRepository: { nameWithOwner: "sam/web" }, headRefOid: "2222222" }
    const data = { repo0: { ...listing, open: { nodes: [fork, pull], totalCount: 2 } } }
    const main: PullRepository = { ...repo, focused: worktrees[0], current: null }
    const [list] = pullLists(JSON.stringify({ data }), [main], owners)

    expect(list.open.map((row) => row.session)).toEqual(["Fix cart totals", undefined])
  })

  it("falls back to the base branch if no PR has the worktree commit", () => {
    const main: PullRepository = { ...repo, focused: worktrees[0], current: null }
    const [list] = pullLists(json, [main], owners)

    expect(list.open[0].session).toBe("Fix cart totals")
  })

  it("orders recent merges by merge time rather than later comments and keeps ten", () => {
    const nodes = Array.from({ length: 11 }, (_, i) => ({
      ...listing.merged.nodes[0],
      number: i + 1,
      mergedAt: new Date(i * 1000).toISOString(),
    }))

    const data = { repo0: { ...listing, merged: { nodes } } }
    const [list] = pullLists(JSON.stringify({ data }), [repo], owners)

    expect(list.merged.map((row) => row.number)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
  })

  it.each(["CLOSED", "MERGED"] as const)("keeps a %s branch card outside the open list", (state) => {
    const data = {
      repo0: {
        ...listing,
        open: { nodes: Array.of<typeof pull>(), totalCount: 0 },
      },
    }

    const [list] = pullLists(JSON.stringify({ data }), [{ ...repo, current: { ...repo.current, state } }], owners)

    expect(list.open).toEqual([])
    expect(list.current.state).toBe(state)
  })

  it("does not identify a detached head as a branch", () => {
    const detached: PullRepository = { ...repo, focused: { ...repo.focused, branch: null }, current: null }
    const data = { repo0: { open: listing.open, merged: listing.merged } }

    expect(pullQuery([detached])).not.toContain("checks: pullRequest(")
    expect(pullLists(JSON.stringify({ data }), [detached], owners)[0].current).toBeNull()
  })

  it("groups repositories and reads branch checks by the PR number resolved by gh", () => {
    const other = { ...repo, name: "Shop/api" }
    const query = pullQuery([repo, other])

    expect(query).toContain("checks: pullRequest(number: 12)")
    expect(query).toContain("headRefOid")
    expect(query.match(/statusCheckRollup/g)).toHaveLength(1)
    expect(query).not.toContain("contexts")
    expect(
      pullLists(JSON.stringify({ data: { repo0: listing, repo1: listing } }), [repo, other], owners).map(
        (list) => list.name,
      ),
    ).toEqual(["Shop/web", "Shop/api"])
  })
})

const place: Place = {
  key: "42",
  project: "shop",
  projectId: "p",
  environmentId: "e",
  on: "mini",
  wanted: "/sessions/42",
  owners,
  repositories: [{ path: "/repo", label: null }],
}

it("retains a stopped session chip without repeatedly scanning worktrees and prefers a live owner", async () => {
  const retained = new RetainedOwners()
  const lists = pullLists(json, [repo], [])
  const calls: string[] = []

  const read = async (projectId: string, environmentId: string) => {
    calls.push(projectId + ":" + environmentId)

    return owners
  }

  await retained.load(place, lists, read)
  await retained.load(place, lists, read)
  expect(calls).toEqual(["p:e"])
  expect(retained.title(lists[0].open[0])).toBe("Fix cart totals")
  expect(retained.title(lists[0].current)).toBe("Fix cart totals")
  expect(retained.title({ ...lists[0].current, session: "Live" })).toBe("Live")
})

const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" })

it("runs gh on the worktree machine, resolves the remote once, then runs one query per refresh", async () => {
  const calls: string[] = []

  const run: typeof exec = async (command, args, opts) => {
    expect(opts.on).toBe("mini")
    expect(opts.timeout).toBeGreaterThan(0)
    expect(opts.timeout).toBeLessThanOrEqual(15_000)

    if (command === "git") return ok(trees)
    expect(opts.cwd).toBe("/sessions/42")
    calls.push([command, ...args.slice(0, 2)].join(" "))

    if (args[0] === "pr") return ok(JSON.stringify(repo.current))

    return ok(
      args[0] === "repo" ? JSON.stringify({ nameWithOwner: repo.name, url: "https://github.com/Shop/web" }) : json,
    )
  }

  const github = new GitHub(run)

  await github.list(place)
  await github.list(place)
  expect(calls).toEqual(["gh repo view", "gh pr view", "gh api graphql", "gh pr view", "gh api graphql"])
})

it("lets gh resolve a checked-out fork PR and matches the worktree chip by number, not the local branch", async () => {
  const fork = { ...pull, headRepository: { nameWithOwner: "sam/web" }, headRefName: "sam-cart" }
  const unrelated = { ...pull, number: 99 }
  const data = { repo0: { ...listing, open: { nodes: [unrelated, fork], totalCount: 2 } } }

  const github = new GitHub(async (command, args, opts) => {
    if (command === "git") {
      expect(args).toEqual(["worktree", "list", "--porcelain"])

      return ok(trees)
    }

    if (args[0] === "repo") return ok(JSON.stringify({ nameWithOwner: repo.name, url: "https://github.com/Shop/web" }))

    if (args[0] === "pr") {
      expect(opts.cwd).toBe("/sessions/42")
      expect(args.slice(0, 3)).toEqual(["pr", "view", "--json"])
      expect(args[3]).not.toContain("statusCheckRollup")

      const view: PullRepository["current"] = { ...fork, commits: undefined }

      return ok(JSON.stringify(view))
    }

    expect(args.at(-1)).toContain('repository(owner: "Shop", name: "web")')

    return ok(JSON.stringify({ data }))
  })

  const [list] = await github.list(place)

  expect(list.current).toEqual(list.open[1])
  expect(list.open[1]).toMatchObject({
    url: "https://github.com/Shop/web/pull/12",
    session: "Fix cart totals",
    checks: "FAILURE",
  })
  expect(list.open[0].session).toBeUndefined()
})

it("keeps the list when gh finds no PR for the focused branch", async () => {
  const github = new GitHub(async (command, args) => {
    if (command === "git") return ok(trees)

    if (args[0] === "repo") return ok(JSON.stringify({ nameWithOwner: repo.name, url: "https://github.com/Shop/web" }))

    if (args[0] === "pr") return { code: 1, stdout: "", stderr: 'no pull requests found for branch "fix/cart"' }

    return ok(json)
  })

  const [list] = await github.list(place)

  expect(list.current).toBeNull()
  expect(list.open[0].number).toBe(12)
  expect(list.open[0].session).toBeUndefined()
})

it.each([
  [127, "", "Install the GitHub CLI on mini"],
  [4, "gh auth login", "Run gh auth login on mini"],
  [1, "no git remotes found", "Not a GitHub repository"],
  [1, "error connecting to api.github.com", "Offline"],
] as const)("reports gh status %i %s without showing process output", async (code, stderr, message) => {
  const github = new GitHub(async (command) => (command === "git" ? ok(trees) : { code, stderr, stdout: "" }))

  await expect(github.list(place)).rejects.toThrow(message)
})
