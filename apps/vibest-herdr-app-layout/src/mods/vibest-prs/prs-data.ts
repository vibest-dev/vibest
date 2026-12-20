import type { VibestIssue } from "@vibest/state/project-focus"

import { githubPull } from "../../shared/github-pull.ts"
import type { worktreeOwners } from "../../shared/vibest-source.ts"
import { ownsWorktree, type OwnerSession, type Place, type Worktree } from "../../shared/worktrees.ts"

type Checks = "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED"

export const BRANCH_FIELDS =
  "number,title,author,headRefName,baseRefName,state,isDraft,mergeable,reviewDecision,additions,deletions,updatedAt"

interface Pull {
  readonly number: number
  readonly title: string
  readonly author: { readonly login: string } | null
  readonly headRepository?: { readonly nameWithOwner: string } | null
  readonly headRefOid?: string
  readonly headRefName: string
  readonly baseRefName: string
  readonly state: "OPEN" | "MERGED" | "CLOSED"
  readonly isDraft: boolean
  readonly mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN"
  readonly reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null
  readonly additions: number
  readonly deletions: number
  readonly updatedAt: string
  readonly commits?: { nodes: { commit: { statusCheckRollup: { state: Checks } | null } }[] }
}

interface Listing {
  readonly open: { nodes: Pull[]; totalCount: number }
  readonly merged: { nodes: (Pull & { mergedAt: string })[] }
  readonly checks?: Pick<Pull, "commits">
}

export interface PullRepository {
  readonly name: string
  readonly worktrees: readonly Worktree[]
  readonly focused: Worktree
  readonly current: Pull | null
}

export const focusedTree = (trees: readonly Worktree[], wanted: string) =>
  trees.find((tree) => ownsWorktree(wanted, tree.path)) ?? trees[0]

const rowFragment = `fragment Rollup on PullRequest {
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}
fragment Row on PullRequest {
  number title author { login } headRepository { nameWithOwner } headRefOid headRefName baseRefName state isDraft mergeable reviewDecision
  additions deletions updatedAt ...Rollup
}`

export const pullQuery = (repos: readonly PullRepository[]): string => {
  const fields = repos.map(({ name, current }, index) => {
    const [owner, repo] = name.split("/")
    const checks = current ? `checks: pullRequest(number: ${current.number}) { ...Rollup }` : ""

    return `repo${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {
      open: pullRequests(first: 100, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) { totalCount nodes { ...Row } }
      merged: pullRequests(first: 100, states: MERGED, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { mergedAt ...Row } }
      ${checks}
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

  return repos.map(({ name, worktrees, focused, current }, index) => {
    const { open, merged, checks } = reply.data[`repo${index}`]

    const others = worktrees.filter((tree) => tree.path !== focused.path)
    const heads = new Set([...open.nodes, ...merged.nodes].map((pull) => pull.headRefOid))

    const worktree = (pull: Pull) => {
      if (pull.number === current?.number) return focused
      const exact = others.find((tree) => tree.head === pull.headRefOid)

      if (exact || pull.headRepository?.nameWithOwner.toLowerCase() !== name.toLowerCase()) return exact

      return others.find((tree) => tree.branch === pull.headRefName && !heads.has(tree.head))
    }

    const row = (pull: Pull) => {
      const { commits, ...fields } = pull
      const tree = worktree(pull)

      return {
        ...fields,
        url: `https://github.com/${name}/pull/${pull.number}`,
        key: `${name.toLowerCase()}#${pull.number}`,
        checks: commits?.nodes[0]?.commit.statusCheckRollup?.state ?? null,
        worktree: tree?.path,
        session: tree && owners.find((owner) => ownsWorktree(owner.directory, tree.path))?.title,
      }
    }

    return {
      name,
      branch: focused.branch,
      current: current ? row({ ...current, ...checks }) : null,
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

export class RetainedOwners {
  private key = ""
  private owners: readonly OwnerSession[] = []

  title(pull: PullRow): string | undefined {
    return (
      pull.session ??
      (pull.worktree && this.owners.find((owner) => ownsWorktree(owner.directory, pull.worktree))?.title)
    )
  }

  async load(place: Place, lists: readonly PullList[], read: typeof worktreeOwners) {
    const missing = new Set<string>()

    for (const list of lists) {
      for (const row of [list.current, ...list.open, ...list.merged]) {
        if (row?.worktree && !row.session) missing.add(row.worktree)
      }
    }

    const key = JSON.stringify([...missing].sort())

    if (key === this.key) return false

    this.owners = missing.size ? await read(place.projectId, place.environmentId) : []
    this.key = key

    return missing.size > 0
  }
}
