import {
  detailQuery,
  type GitHubRepository,
  listQuery,
  pullDetail,
  pullRows,
  ghFailed,
  ghNotStarted,
} from "@vibest/state/pulls"
import { type OwnerSession, parseWorktrees } from "@vibest/state/worktrees"
import type { exec } from "herdr"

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
    try {
      return await this.run(command, args, { cwd, on: place.on, timeout: TIMEOUT })
    } catch (error) {
      throw new GitHubNotice(ghNotStarted(String(error), place.on))
    }
  }

  private async api(place: GitHubPlace, ...args: string[]): Promise<string> {
    const result = await this.exec(place, "gh", ["api", ...args, "--hostname", "github.com"])

    if (result.code === 0) return result.stdout

    throw new GitHubNotice(ghFailed(result.code, result.stderr, place.on))
  }

  private graphql(place: GitHubPlace, query: string): Promise<string> {
    return this.api(place, "graphql", "-f", `query=${query}`)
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

  diff(place: GitHubPlace, repository: string, number: number): Promise<string> {
    return this.api(place, `repos/${repository}/pulls/${number}`, "-H", "Accept: application/vnd.github.v3.diff")
  }
}
