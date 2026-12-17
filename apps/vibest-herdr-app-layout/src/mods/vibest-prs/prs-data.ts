import { githubPull } from "../../shared/github-pull.ts"
import type { VibestIssue } from "../../shared/vibest-source.ts"
import { ownsWorktree, type OwnerSession, type Worktree } from "../../shared/worktrees.ts"

type Checks = "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED"

interface Pull {
  readonly number: number
  readonly title: string
  readonly author: { readonly login: string } | null
  readonly headRefName: string
  readonly baseRefName: string
  readonly state: "OPEN" | "MERGED" | "CLOSED"
  readonly isDraft: boolean
  readonly mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN"
  readonly reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null
  readonly additions: number
  readonly deletions: number
  readonly updatedAt: string
  readonly commits: { nodes: { commit: { statusCheckRollup: { state: Checks } | null } }[] }
}

interface Listing {
  readonly open: { nodes: Pull[]; totalCount: number }
  readonly merged: { nodes: (Pull & { mergedAt: string })[] }
  readonly current?: { nodes: Pull[] }
}

export interface PullRepository {
  readonly name: string
  readonly worktrees: readonly Worktree[]
  readonly branch: string | null
}

export const focusedTree = (trees: readonly Worktree[], wanted: string) =>
  trees.find((tree) => ownsWorktree(wanted, tree.path)) ?? trees[0]

const rowFragment = `fragment Row on PullRequest {
  number title author { login } headRefName baseRefName state isDraft mergeable reviewDecision
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  additions deletions updatedAt
}`

export const pullQuery = (repos: readonly PullRepository[]): string => {
  const fields = repos.map(({ name, branch }, index) => {
    const [owner, repo] = name.split("/")

    const current =
      branch === null
        ? ""
        : `current: pullRequests(first: 1, states: [OPEN, MERGED, CLOSED], headRefName: ${JSON.stringify(branch)}, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ...Row } }`

    return `repo${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {
      open: pullRequests(first: 100, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) { totalCount nodes { ...Row } }
      merged: pullRequests(first: 100, states: MERGED, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { mergedAt ...Row } }
      ${current}
    }`
  })

  return `query { ${fields.join("\n")} } ${rowFragment}`
}

export const pullLinks = (issues: readonly Pick<VibestIssue, "artifacts" | "number">[]) => {
  const links = new Map<string, number>()

  for (const issue of issues) {
    for (const artifact of issue.artifacts) {
      const pull = githubPull(artifact)

      if (pull) links.set(`${pull.repository}#${pull.number}`, issue.number)
    }
  }

  return links
}

export const pullLists = (json: string, repos: readonly PullRepository[], owners: readonly OwnerSession[]) => {
  const reply: { data: Record<string, Listing>; errors?: readonly { message: string }[] } = JSON.parse(json)

  if (reply.errors?.length) throw new Error("GitHub could not list pull requests")

  return repos.map(({ name, branch, worktrees }, index) => {
    const { open, merged, current } = reply.data[`repo${index}`]

    const row = (pull: Pull) => {
      const { commits, ...fields } = pull
      const tree = worktrees.find((tree) => tree.branch === pull.headRefName)

      return {
        ...fields,
        url: `https://github.com/${name}/pull/${pull.number}`,
        key: `${name.toLowerCase()}#${pull.number}`,
        checks: commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
        session: tree && owners.find((owner) => ownsWorktree(owner.directory, tree.path))?.title,
      }
    }

    const match = open.nodes.find((pull) => pull.headRefName === branch) ?? current?.nodes[0]

    return {
      name,
      branch,
      current: match ? row(match) : null,
      open: open.nodes.map(row),
      total: open.totalCount,
      merged: merged.nodes
        .sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt))
        .slice(0, 10)
        .map(row),
    }
  })
}

export type PullList = ReturnType<typeof pullLists>[number]

export type PullRow = PullList["open"][number]
