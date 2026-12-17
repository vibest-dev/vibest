import { githubPull } from "../../shared/github-pull.ts"
import type { VibestIssue, worktreeOwners } from "../../shared/vibest-source.ts"
import { ownsWorktree, type OwnerSession, type Place, type Worktree } from "../../shared/worktrees.ts"

type Checks = "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED"

interface Pull {
  readonly number: number
  readonly title: string
  readonly author: { readonly login: string } | null
  readonly headRepository: { readonly nameWithOwner: string } | null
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

interface BranchHead {
  readonly repository: string | undefined
  readonly ref: string
}

export const trackedHeads = (refs: string, remotes: string) => {
  const names = new Map<string, string>()

  for (const line of remotes.split("\n")) {
    const [remote, url, use] = line.split(/\s+/)
    const name = /^(?:(?:https?|ssh|git):\/\/)?(?:[^@/]+@)?github\.com(?::\d+)?[:/]([^/]+\/[^/]+?)\/?$/i.exec(url)?.[1]

    if (name) names.set(remote + use, name.replace(/\.git$/i, ""))
  }

  const heads = new Map<string, BranchHead>()

  for (const line of refs.split("\n")) {
    const [branch, upstream, tracked, push, destination] = line.split("\t")
    const prefix = `refs/remotes/${push}/`

    if (push && destination?.startsWith(prefix)) {
      heads.set(branch, { repository: names.get(push + "(push)"), ref: destination.slice(prefix.length) })
    } else if (upstream && upstream !== "." && tracked) {
      heads.set(branch, { repository: names.get(upstream + "(fetch)"), ref: tracked.replace(/^refs\/heads\//, "") })
    }
  }

  return heads
}

export interface PullRepository {
  readonly name: string
  readonly worktrees: readonly Worktree[]
  readonly branch: string | null
  readonly tracked: ReadonlyMap<string, BranchHead>
}

const headOf = (repo: PullRepository, branch: string): BranchHead =>
  repo.tracked.get(branch) ?? { repository: repo.name, ref: branch }

export const focusedTree = (trees: readonly Worktree[], wanted: string) =>
  trees.find((tree) => ownsWorktree(wanted, tree.path)) ?? trees[0]

const rowFragment = `fragment Row on PullRequest {
  number title author { login } headRepository { nameWithOwner } headRefName baseRefName state isDraft mergeable reviewDecision
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  additions deletions updatedAt
}`

export const pullQuery = (repos: readonly PullRepository[]): string => {
  const fields = repos.map((repository, index) => {
    const { name, branch } = repository
    const [owner, repo] = name.split("/")

    const current =
      branch === null
        ? ""
        : `current: pullRequests(first: 100, states: [OPEN, MERGED, CLOSED], headRefName: ${JSON.stringify(headOf(repository, branch).ref)}, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ...Row } }`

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

  return repos.map((repository, index) => {
    const { name, branch, worktrees } = repository
    const { open, merged, current } = reply.data[`repo${index}`]

    const matches = (pull: Pull, local: string | null) => {
      if (!pull.headRepository || local === null) return false
      const head = headOf(repository, local)

      return (
        head.repository?.toLowerCase() === pull.headRepository.nameWithOwner.toLowerCase() &&
        head.ref === pull.headRefName
      )
    }

    const onBranch = (pull: Pull) => matches(pull, branch)

    const row = (pull: Pull) => {
      const { commits, ...fields } = pull
      const tree = worktrees.find((tree) => matches(pull, tree.branch))

      return {
        ...fields,
        url: `https://github.com/${name}/pull/${pull.number}`,
        key: `${name.toLowerCase()}#${pull.number}`,
        checks: commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
        worktree: tree?.path,
        session: tree && owners.find((owner) => ownsWorktree(owner.directory, tree.path))?.title,
      }
    }

    const match = open.nodes.find(onBranch) ?? current?.nodes.find(onBranch)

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
