import { NO_PULLS, type PullList, type PullRow } from "@vibest/state/pulls"
import type { exec } from "herdr"
import { describe, expect, it } from "vitest"

import { GitHub, type GitHubPlace } from "./github.ts"

const trees = `worktree /sessions/42
HEAD 2222222
branch refs/heads/fix/cart
`

const none = { totalCount: 0, nodes: [] as const }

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
  mergeable: "MERGEABLE",
  reviewDecision: "APPROVED",
  commits: none,
}

const replied = <T>(nodes: readonly T[]) =>
  JSON.stringify({ data: { r0: { pullRequests: { totalCount: nodes.length, nodes } } } })

const merged = { ...pull, number: 11, url: "https://github.com/Shop/web/pull/11", state: "MERGED" }

const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" })

const place: GitHubPlace = {
  on: "mini",
  cwd: "/repo",
  owners: [{ sessionId: "ses_cart", directory: "/sessions/42/", title: "Fix cart totals" }],
  repositories: [{ path: "/repo", name: "shop/web" }],
}

describe("GitHub CLI", () => {
  it("runs read-only commands on the project machine", async () => {
    const calls: string[] = []

    const github = new GitHub(async (command, args, opts) => {
      expect(opts.on).toBe("mini")
      calls.push([command, ...args.slice(0, 2)].join(" "))

      return ok(command === "git" ? trees : replied(args.join(" ").includes("states: OPEN") ? [pull] : []))
    })

    const { rows } = await github.list(place, NO_PULLS, () => {})

    expect(calls).toEqual(["git worktree list", "gh api graphql", "gh api graphql", "gh api graphql"])
    expect(rows[0]?.agent).toBe("Fix cart totals")
  })

  it("shows what GitHub gave at once, also when it does not answer for the others", async () => {
    const shown: number[][] = []
    const states: string[][] = []

    const run: typeof exec = async (command, args) => {
      const query = args.join(" ")

      if (command === "git") return ok(trees)

      if (query.includes("states: OPEN")) return ok(replied([pull]))

      if (query.includes("states: MERGED")) return ok(replied([merged]))

      return { code: 1, stdout: "", stderr: "gh: HTTP 502" }
    }

    const show = (list: PullList, answered: readonly PullRow[]) => {
      shown.push(list.rows.map((row) => row.number))
      states.push(answered.map((row) => row.state))
    }

    await expect(new GitHub(run).list(place, NO_PULLS, show)).rejects.toThrow("GitHub did not answer")
    expect(shown).toEqual([[12], [12, 11]])
    expect(states).toEqual([["open"], ["merged"]])
  })

  it("shows a pull request also when GitHub does not say what is next, and changes nothing that it refuses", async () => {
    const detail = {
      ...pull,
      body: "",
      author: { login: "din" },
      baseRefName: "main",
      files: none,
      tip: none,
      reviews: none,
    }

    const run: typeof exec = async (command, args) => {
      const query = args.join(" ")

      if (command === "git") return ok(trees)

      if (query.includes("baseRefName")) return ok(JSON.stringify({ data: { r0: { pullRequest: detail } } }))

      return { code: 1, stdout: "", stderr: "gh: Pull request is not mergeable" }
    }

    const github = new GitHub(run)
    const now = await github.pull(place, "shop/web", 12)

    expect(now).toMatchObject({ next: null, follow: null, worktrees: [{ branch: "fix/cart" }] })
    await expect(github.act(place, "mutation {}")).rejects.toThrow("Pull request is not mergeable")
  })

  it.each([
    [127, "", "Install the GitHub CLI on mini"],
    [4, "gh auth login", "Run gh auth login on mini"],
    [1, "error connecting to api.github.com", "Offline"],
    [1, "gh: HTTP 502", "GitHub did not answer"],
  ] as const)("reports gh status %i %s without showing process output", async (code, stderr, message) => {
    const run: typeof exec = async (command) => (command === "git" ? ok(trees) : { code, stderr, stdout: "" })

    await expect(new GitHub(run).list(place, NO_PULLS, () => {})).rejects.toThrow(message)
  })
})
