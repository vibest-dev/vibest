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

const json = JSON.stringify({ data: { r0: { open: { totalCount: 1, nodes: [pull] }, merged: none, closed: none } } })

const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" })

const place: GitHubPlace = {
  on: "mini",
  cwd: "/repo",
  owners: [{ directory: "/sessions/42/", title: "Fix cart totals" }],
  repositories: [{ path: "/repo", name: "shop/web" }],
}

describe("GitHub CLI", () => {
  it("runs read-only commands on the project machine", async () => {
    const calls: string[] = []

    const github = new GitHub(async (command, args, opts) => {
      expect(opts.on).toBe("mini")
      calls.push([command, ...args.slice(0, 2)].join(" "))

      return ok(command === "git" ? trees : json)
    })

    const { rows } = await github.list(place)

    expect(calls).toEqual(["git worktree list", "gh api graphql"])
    expect(rows[0]?.agent).toBe("Fix cart totals")
  })

  it.each([
    [127, "", "Install the GitHub CLI on mini"],
    [4, "gh auth login", "Run gh auth login on mini"],
    [1, "error connecting to api.github.com", "Offline"],
  ] as const)("reports gh status %i %s without showing process output", async (code, stderr, message) => {
    const run: typeof exec = async (command) => (command === "git" ? ok(trees) : { code, stderr, stdout: "" })

    await expect(new GitHub(run).list(place)).rejects.toThrow(message)
  })
})
