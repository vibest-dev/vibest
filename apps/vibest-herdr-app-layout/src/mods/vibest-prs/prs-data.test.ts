import type { exec } from "herdr"
import { describe, expect, it } from "vitest"

import { parseWorktrees, type Place } from "../../shared/worktrees.ts"
import { GitHub } from "./github.ts"
import {
  focusedTree,
  pullLinks,
  pullLists,
  pullQuery,
  type PullRepository,
  RetainedOwners,
  trackedHeads,
} from "./prs-data.ts"

const trees = `worktree /repo
HEAD 1111111
branch refs/heads/main

worktree /sessions/42
HEAD 2222222
branch refs/heads/fix/cart
`

const worktrees = parseWorktrees(trees)
const repo = { name: "Shop/web", worktrees, branch: "fix/cart", tracked: trackedHeads("", "") }
const owners = [{ directory: "/sessions/42/", title: "Fix cart totals" }]

const pull = {
  number: 12,
  title: "Include discounts",
  author: { login: "sam" },
  headRepository: { nameWithOwner: "shop/Web" },
  headRefName: repo.branch,
  baseRefName: "main",
  state: "OPEN",
  isDraft: true,
  mergeable: "CONFLICTING",
  reviewDecision: "CHANGES_REQUESTED",
  additions: 13,
  deletions: 5,
  updatedAt: "2026-02-03T12:23:00Z",
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
}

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
  current: { nodes: [pull] },
}

const json = JSON.stringify({ data: { repo0: listing } })

describe("project pull requests", () => {
  it("uses the focused worktree, including a repository below the session directory", () => {
    expect(focusedTree(worktrees, "/sessions/42").branch).toBe(repo.branch)
    expect(
      focusedTree(
        [
          { ...worktrees[0], path: "/repo/web" },
          { ...worktrees[1], path: "/sessions/42/web" },
        ],
        "/sessions/42",
      ).branch,
    ).toBe(repo.branch)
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
    const data = { repo0: { ...listing, open: { nodes: [fork], totalCount: 1 }, current: { nodes: [fork] } } }
    const main = { ...repo, branch: "main" }
    const [list] = pullLists(JSON.stringify({ data }), [main], [{ directory: "/repo", title: "Local" }])

    expect(list.current).toBeNull()
    expect(list.open[0].number).toBe(fork.number)
    expect(list.open[0].session).toBeUndefined()
  })

  it("matches a fork head by its push destination even when the upstream is the base", () => {
    const tracked = trackedHeads(
      "fix/cart\tupstream\trefs/heads/main\torigin\trefs/remotes/origin/cart-review",
      "upstream\thttps://github.com/Shop/web.git (fetch)\norigin\tgit@github.com:sam/web.git (push)",
    )

    const fork = { ...pull, headRepository: { nameWithOwner: "sam/web" }, headRefName: "cart-review" }
    const data = { repo0: { ...listing, open: { nodes: [fork], totalCount: 1 }, current: { nodes: [fork] } } }
    const [list] = pullLists(JSON.stringify({ data }), [{ ...repo, tracked }], owners)

    expect(pullQuery([{ ...repo, tracked }])).toContain('headRefName: "cart-review"')
    expect(list.current).toMatchObject({ headRefName: "cart-review", session: "Fix cart totals" })
  })

  it("finds the local merged head behind a newer fork with the same branch name", () => {
    const fork = { ...pull, headRepository: { nameWithOwner: "sam/web" } }
    const current = { nodes: [fork, { ...pull, state: "MERGED", number: 10 }] }
    const data = { repo0: { ...listing, open: { nodes: [fork], totalCount: 1 }, current } }
    const [list] = pullLists(JSON.stringify({ data }), [repo], owners)

    expect(list.current).toMatchObject({ number: 10, session: "Fix cart totals" })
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

  it.each(["CLOSED", "MERGED"])("keeps a %s branch card outside the open list", (state) => {
    const data = {
      repo0: {
        ...listing,
        open: { nodes: Array.of<typeof pull>(), totalCount: 0 },
        current: { nodes: [{ ...pull, state }] },
      },
    }

    const [list] = pullLists(JSON.stringify({ data }), [repo], owners)

    expect(list.open).toEqual([])
    expect(list.current.state).toBe(state)
  })

  it("does not identify a detached head as a branch", () => {
    const detached: PullRepository = { ...repo, branch: null }
    const data = { repo0: { open: listing.open, merged: listing.merged } }

    expect(pullQuery([detached])).not.toContain("headRefName:")
    expect(pullLists(JSON.stringify({ data }), [detached], owners)[0].current).toBeNull()
  })

  it("groups repositories with a single query and keeps branch names inside a string", () => {
    const other = { ...repo, name: "Shop/api", branch: 'test"branch' }
    const query = pullQuery([repo, other])

    expect(query).toContain(JSON.stringify(other.branch))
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

    return ok(
      args[0] === "repo" ? JSON.stringify({ nameWithOwner: repo.name, url: "https://github.com/Shop/web" }) : json,
    )
  }

  const github = new GitHub(run)

  await github.list(place)
  await github.list(place)
  expect(calls).toEqual(["gh repo view", "gh api graphql", "gh api graphql"])
})

it("shows the tracked origin fork in This branch and on its open row while querying the default upstream", async () => {
  const fork = { ...pull, headRepository: { nameWithOwner: "sam/web" } }
  const data = { repo0: { ...listing, open: { nodes: [fork], totalCount: 1 }, current: { nodes: [fork] } } }

  const github = new GitHub(async (command, args) => {
    if (command === "git") {
      if (args[0] === "worktree") return ok(trees)

      if (args[0] === "for-each-ref") return ok("fix/cart\torigin\trefs/heads/fix/cart\t\t\n")

      return ok("origin\thttps://github.com/sam/web.git (fetch)\norigin\thttps://github.com/sam/web.git (push)")
    }

    if (args[0] === "repo") return ok(JSON.stringify({ nameWithOwner: repo.name, url: "https://github.com/Shop/web" }))
    expect(args.at(-1)).toContain('repository(owner: "Shop", name: "web")')

    return ok(JSON.stringify({ data }))
  })

  const [list] = await github.list(place)

  expect(list.current).toEqual(list.open[0])
  expect(list.open[0]).toMatchObject({ url: "https://github.com/Shop/web/pull/12", session: "Fix cart totals" })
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
