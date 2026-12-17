import type { exec } from "herdr"

import { parseWorktrees, type Place } from "../../shared/worktrees.ts"
import { focusedTree, pullLists, pullQuery, type PullRepository, trackedHeads } from "./prs-data.ts"

export class GitHubNotice extends Error {}

export class GitHub {
  readonly names = new Map<string, string>()

  constructor(private readonly run: typeof exec) {}

  async list(place: Place) {
    const expires = Date.now() + 15_000
    const machine = place.on ?? "this machine"

    const execute = async (command: string, args: string[], cwd: string) => {
      const timeout = expires - Date.now()

      if (timeout <= 0) throw new GitHubNotice("Offline")

      try {
        return await this.run(command, args, { cwd, on: place.on, timeout })
      } catch (error) {
        if (command === "gh" && /no such file|not found|not installed|enoent/i.test(String(error)))
          throw new GitHubNotice(`Install the GitHub CLI on ${machine}`)

        throw new GitHubNotice("Offline")
      }
    }

    const gh = async (cwd: string, args: string[]) => {
      const result = await execute("gh", args, cwd)

      if (result.code === 0) return result.stdout

      if (result.code === 127) throw new GitHubNotice(`Install the GitHub CLI on ${machine}`)

      if (/no git remotes|none of the git remotes|not a github repository|no github remotes/i.test(result.stderr))
        return null

      if (result.code === 4 || /gh auth login|HTTP 401|bad credentials/i.test(result.stderr)) {
        const auth = await execute("gh", ["auth", "status", "--hostname", "github.com"], cwd)

        if (auth.code !== 0) throw new GitHubNotice(`Run gh auth login on ${machine}`)
      }

      throw new GitHubNotice("Offline")
    }

    const repos: PullRepository[] = []
    let cwd = place.wanted

    for (const { path } of place.repositories) {
      const result = await execute("git", ["worktree", "list", "--porcelain"], path)

      if (result.code !== 0) continue
      const worktrees = parseWorktrees(result.stdout)
      const tree = focusedTree(worktrees, place.wanted)

      if (!tree) continue
      let name = this.names.get(path)

      if (!name) {
        const text = await gh(tree.path, ["repo", "view", "--json", "nameWithOwner,url"])

        if (!text) continue
        const repo: { nameWithOwner: string; url: string } = JSON.parse(text)

        if (!repo.url.startsWith("https://github.com/")) continue
        name = repo.nameWithOwner
        this.names.set(path, name)
      }

      const refs = await execute(
        "git",
        [
          "for-each-ref",
          "--format=%(refname:strip=2)%09%(upstream:remotename)%09%(upstream:remoteref)%09%(push:remotename)%09%(push)",
          "refs/heads",
        ],
        tree.path,
      )

      const remotes = await execute("git", ["remote", "-v"], tree.path)

      if (refs.code !== 0 || remotes.code !== 0) throw new GitHubNotice("Cannot read Git tracking branches")
      cwd = tree.path
      repos.push({ name, worktrees, branch: tree.branch, tracked: trackedHeads(refs.stdout, remotes.stdout) })
    }

    if (!repos.length) throw new GitHubNotice("Not a GitHub repository")
    const data = await gh(cwd, ["api", "graphql", "--hostname", "github.com", "-f", `query=${pullQuery(repos)}`])

    return pullLists(data, repos, place.owners)
  }
}
