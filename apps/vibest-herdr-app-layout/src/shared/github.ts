import {
  branchPull,
  type BranchPull,
  branchQuery,
  ghRefused,
  nextQuery,
  type PullSteps,
  pullSteps,
} from "@vibest/state/finish"
import {
  CONNECTIONS,
  detailQuery,
  type GitHubRepository,
  listQuery,
  pullDetail,
  type PullDetail,
  type PullList,
  type PullRow,
  pullRows,
  ghFailed,
  ghNotStarted,
} from "@vibest/state/pulls"
import { type OwnerSession, parseWorktrees, type Worktree } from "@vibest/state/worktrees"
import type { exec } from "herdr"

export class GitHubNotice extends Error {}

export interface GitHubPlace {
  readonly on: string | null
  readonly cwd: string
  readonly owners: readonly OwnerSession[]
  readonly repositories: readonly { readonly path: string; readonly name: string }[]
}

export interface PullNow extends PullSteps {
  readonly detail: PullDetail
  readonly worktrees: readonly Worktree[]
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

  private async api(place: GitHubPlace, args: string[], why = ghFailed): Promise<string> {
    const result = await this.exec(place, "gh", ["api", ...args, "--hostname", "github.com"])

    if (result.code === 0) return result.stdout

    throw new GitHubNotice(why(result.code, result.stderr, place.on))
  }

  private graphql(place: GitHubPlace, query: string): Promise<string> {
    return this.api(place, ["graphql", "-f", `query=${query}`])
  }

  private async worktrees(place: GitHubPlace, path: string): Promise<Worktree[]> {
    const trees = await this.exec(place, "git", ["worktree", "list", "--porcelain"], path).catch((): null => null)

    return trees?.code === 0 ? parseWorktrees(trees.stdout) : []
  }

  async list(
    place: GitHubPlace,
    known: PullList,
    show: (list: PullList, answered: readonly PullRow[]) => void,
  ): Promise<PullList> {
    const repos: GitHubRepository[] = await Promise.all(
      place.repositories.map(async ({ path, name }) => ({ name, worktrees: await this.worktrees(place, path) })),
    )

    const names = repos.map((r) => r.name)
    let list = known

    const asked = await Promise.allSettled(
      CONNECTIONS.map(async (of) => {
        const reply = await this.graphql(place, listQuery(names, of))

        const before = new Set(list.rows)

        list = pullRows(reply, repos, place.owners, of, list)
        show(
          list,
          list.rows.filter((row) => !before.has(row)),
        )
      }),
    )

    const failed = asked.find((each) => each.status === "rejected")

    if (failed) throw failed.reason

    return list
  }

  async pull(place: GitHubPlace, repository: string, number: number): Promise<PullNow> {
    const folder = place.repositories.find((each) => each.name.toLowerCase() === repository.toLowerCase())

    const [shown, now, worktrees] = await Promise.all([
      this.graphql(place, detailQuery(repository, number)),
      this.graphql(place, nextQuery(repository, number)).catch((): null => null),
      folder ? this.worktrees(place, folder.path) : [],
    ])

    const detail = pullDetail(shown)

    return {
      detail,
      worktrees,
      ...(now === null ? { next: null, follow: null, isCrossRepository: false } : pullSteps(now, detail)),
    }
  }

  async branchPull(place: GitHubPlace, repository: string, branch: string): Promise<BranchPull | null> {
    return branchPull(await this.graphql(place, branchQuery(repository, branch)))
  }

  async act(place: GitHubPlace, mutation: string): Promise<void> {
    await this.api(place, ["graphql", "-f", `query=${mutation}`], ghRefused)
  }

  diff(place: GitHubPlace, repository: string, number: number): Promise<string> {
    return this.api(place, [`repos/${repository}/pulls/${number}`, "-H", "Accept: application/vnd.github.v3.diff"])
  }
}
