import type { exec } from "herdr"

import { parseWorktrees, type OwnerSession } from "../../shared/worktrees.ts"
import { detailQuery, type GitHubRepository, listQuery, pullDetail, pullRows } from "./prs-data.ts"

export class GitHubNotice extends Error {}

export interface GitHubPlace {
  readonly on: string | null
  readonly cwd: string
  readonly owners: readonly OwnerSession[]
  readonly repositories: readonly { readonly path: string; readonly name: string }[]
}

const TIMEOUT = 15_000

export class GitHub {
  constructor(private readonly run: typeof exec) {}

  private async exec(place: GitHubPlace, command: string, args: string[], cwd = place.cwd) {
    const machine = place.on ?? "this machine"

    try {
      const result = await this.run(command, args, { cwd, on: place.on, timeout: TIMEOUT })

      if (command === "gh" && result.code === 127) throw new GitHubNotice(`Install the GitHub CLI on ${machine}`)

      return result
    } catch (error) {
      if (error instanceof GitHubNotice) throw error

      if (command === "gh" && /no such file|not found|not installed|enoent/i.test(String(error)))
        throw new GitHubNotice(`Install the GitHub CLI on ${machine}`)

      throw new GitHubNotice("Offline")
    }
  }

  private async graphql(place: GitHubPlace, query: string): Promise<string> {
    const result = await this.exec(place, "gh", ["api", "graphql", "--hostname", "github.com", "-f", `query=${query}`])

    if (result.code === 0) return result.stdout

    if (result.code === 4 || /gh auth login|HTTP 401|bad credentials/i.test(result.stderr))
      throw new GitHubNotice(`Run gh auth login on ${place.on ?? "this machine"}`)

    throw new GitHubNotice("Offline")
  }

  async list(place: GitHubPlace) {
    const repos: GitHubRepository[] = await Promise.all(
      place.repositories.map(async ({ path, name }): Promise<GitHubRepository> => {
        const trees = await this.exec(place, "git", ["worktree", "list", "--porcelain"], path).catch((): null => null)

        return { name, worktrees: trees?.code === 0 ? parseWorktrees(trees.stdout) : [] }
      }),
    )

    return pullRows(await this.graphql(place, listQuery(repos.map((r) => r.name))), repos, place.owners)
  }

  async detail(place: GitHubPlace, repository: string, number: number) {
    return pullDetail(await this.graphql(place, detailQuery(repository, number)))
  }
}
