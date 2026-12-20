import type { PullState } from "../../shared/github-pull.ts"
import { PULL_STATES } from "../../shared/github-pull.ts"
import { ownsWorktree, type OwnerSession, type Worktree } from "../../shared/worktrees.ts"

export type Blocker = "checks" | "conflicts" | "changes"

export const BLOCKERS: readonly Blocker[] = ["checks", "conflicts", "changes"]

export const BLOCKER_LABELS = {
  checks: "Failing checks",
  conflicts: "Merge conflicts",
  changes: "Changes requested",
} as const satisfies Record<Blocker, string>

type GitHubState = "OPEN" | "MERGED" | "CLOSED"

interface ListedPull {
  readonly number: number
  readonly title: string
  readonly url: string
  readonly state: GitHubState
  readonly isDraft: boolean
  readonly additions: number
  readonly deletions: number
  readonly updatedAt: string
  readonly headRefName: string
  readonly mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN"
  readonly reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null
  readonly commits: { readonly nodes: readonly { commit: { statusCheckRollup: { state: string } | null } }[] }
}

export interface GitHubRepository {
  readonly name: string
  readonly worktrees: readonly Worktree[]
}

export interface PullRow {
  readonly url: string
  readonly repository: string
  readonly number: number
  readonly title: string
  readonly state: PullState
  readonly additions: number
  readonly deletions: number
  readonly updatedAt: number
  readonly blockers: readonly Blocker[]
  readonly agent: string | null
}

const ROW = `fragment Row on PullRequest {
  number title url state isDraft additions deletions updatedAt headRefName mergeable reviewDecision
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}`

const repository = (name: string, index: number, fields: string) => {
  const [owner, repo] = name.split("/")

  return `r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { ${fields} }`
}

const connection = (state: GitHubState) =>
  `${state.toLowerCase()}: pullRequests(first: 100, states: ${state}, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { ...Row } }`

export const listQuery = (names: readonly string[]): string =>
  `query { ${names.map((name, i) => repository(name, i, (["OPEN", "MERGED", "CLOSED"] as const).map(connection).join(" "))).join(" ")} } ${ROW}`

export const pullState = (state: GitHubState, draft: boolean): PullState =>
  state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : draft ? "draft" : "open"

const blockers = (pull: ListedPull): Blocker[] => {
  const checks = pull.commits.nodes[0]?.commit.statusCheckRollup?.state

  return [
    ...(checks === "FAILURE" || checks === "ERROR" ? (["checks"] as const) : []),
    ...(pull.mergeable === "CONFLICTING" ? (["conflicts"] as const) : []),
    ...(pull.reviewDecision === "CHANGES_REQUESTED" ? (["changes"] as const) : []),
  ]
}

const reply = <T>(json: string): T => {
  const parsed: { data: T; errors?: readonly { message: string }[] } = JSON.parse(json)

  if (parsed.errors?.length) throw new Error(parsed.errors[0]!.message)

  return parsed.data
}

export const pullRows = (json: string, repos: readonly GitHubRepository[], owners: readonly OwnerSession[]) => {
  const data = reply<Record<string, Record<"open" | "merged" | "closed", { nodes: ListedPull[] }>>>(json)

  return repos.flatMap(({ name, worktrees }, index) => {
    const agent = (branch: string) => {
      const tree = worktrees.find((w) => w.branch === branch)

      return (tree && owners.find((owner) => ownsWorktree(owner.directory, tree.path))?.title) || null
    }

    const { open, merged, closed } = data[`r${index}`]!

    return [...open.nodes, ...merged.nodes, ...closed.nodes].map((pull): PullRow => ({
      url: pull.url,
      repository: name,
      number: pull.number,
      title: pull.title,
      state: pullState(pull.state, pull.isDraft),
      additions: pull.additions,
      deletions: pull.deletions,
      updatedAt: Date.parse(pull.updatedAt),
      blockers: blockers(pull),
      agent: agent(pull.headRefName),
    }))
  })
}

export interface PullFilter {
  readonly query: string
  readonly states: ReadonlySet<string>
  readonly blockers: ReadonlySet<string>
  readonly agents: ReadonlySet<string>
}

export interface PullGroup {
  readonly state: PullState
  readonly rows: readonly PullRow[]
  readonly folded: boolean
}

const matches = (row: PullRow, { query, states, blockers, agents }: PullFilter): boolean => {
  const text = query.trim().toLowerCase().replace(/^#/, "")

  return (
    (!text || row.title.toLowerCase().includes(text) || String(row.number).startsWith(text)) &&
    (!states.size || states.has(row.state)) &&
    (!blockers.size || row.blockers.some((b) => blockers.has(b))) &&
    (!agents.size || (row.agent !== null && agents.has(row.agent)))
  )
}

export const pullGroups = (rows: readonly PullRow[], filter: PullFilter, expanded: ReadonlySet<PullState>) => {
  const shown = rows.filter((row) => matches(row, filter)).sort((a, b) => b.updatedAt - a.updatedAt)

  return PULL_STATES.flatMap((state): PullGroup[] => {
    const group = shown.filter((row) => row.state === state)

    return group.length ? [{ state, rows: group, folded: !expanded.has(state) && !filter.query.trim() }] : []
  })
}

export const pullAgents = (rows: readonly PullRow[]): string[] =>
  [...new Set(rows.flatMap((row) => (row.agent === null ? [] : [row.agent])))].sort()

type CheckState = "pass" | "fail" | "pending"

interface CheckNode {
  readonly __typename: "CheckRun" | "StatusContext"
  readonly name?: string
  readonly conclusion?: string | null
  readonly context?: string
  readonly state?: string
}

const checkState = (node: CheckNode): CheckState => {
  const value = node.__typename === "CheckRun" ? node.conclusion : node.state

  if (value === "SUCCESS" || value === "NEUTRAL" || value === "SKIPPED") return "pass"

  if (!value || value === "PENDING" || value === "EXPECTED") return "pending"

  return "fail"
}

export const detailQuery = (name: string, number: number): string =>
  `query { ${repository(
    name,
    0,
    `pullRequest(number: ${number}) {
      number title url state isDraft body author { login } headRefName baseRefName additions deletions
      files(first: 100) { nodes { path additions deletions } }
      commits(first: 100) { totalCount nodes { commit { abbreviatedOid messageHeadline committedDate author { name user { login } } } } }
      tip: commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
        __typename ... on CheckRun { name conclusion } ... on StatusContext { context state }
      } } } } } }
      reviews(first: 100) { nodes { author { login } state body submittedAt } }
    }`,
  )} }`

interface DetailReply {
  readonly number: number
  readonly title: string
  readonly url: string
  readonly state: GitHubState
  readonly isDraft: boolean
  readonly body: string
  readonly author: { readonly login: string } | null
  readonly headRefName: string
  readonly baseRefName: string
  readonly additions: number
  readonly deletions: number
  readonly files: { nodes: { path: string; additions: number; deletions: number }[] }
  readonly commits: {
    totalCount: number
    nodes: {
      commit: {
        abbreviatedOid: string
        messageHeadline: string
        committedDate: string
        author: { name: string | null; user: { login: string } | null } | null
      }
    }[]
  }
  readonly tip: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: CheckNode[] } } | null } }[] }
  readonly reviews: {
    nodes: { author: { login: string } | null; state: string; body: string; submittedAt: string | null }[]
  }
}

const REVIEW_LABELS = new Map([
  ["APPROVED", "Approved"],
  ["CHANGES_REQUESTED", "Requested changes"],
  ["COMMENTED", "Commented"],
  ["DISMISSED", "Dismissed"],
  ["PENDING", "Pending"],
])

export const pullDetail = (json: string) => {
  const pull = reply<{ r0: { pullRequest: DetailReply | null } }>(json).r0.pullRequest

  if (!pull) throw new Error("Pull request not found")

  const checks = (pull.tip.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []).map((node) => ({
    name: (node.__typename === "CheckRun" ? node.name : node.context) ?? "",
    state: checkState(node),
  }))

  return {
    number: pull.number,
    title: pull.title,
    url: pull.url,
    state: pullState(pull.state, pull.isDraft),
    body: pull.body,
    author: pull.author?.login ?? null,
    head: pull.headRefName,
    base: pull.baseRefName,
    additions: pull.additions,
    deletions: pull.deletions,
    files: pull.files.nodes,
    commitCount: pull.commits.totalCount,
    commits: pull.commits.nodes.map(({ commit }) => ({
      oid: commit.abbreviatedOid,
      headline: commit.messageHeadline,
      at: Date.parse(commit.committedDate),
      author: commit.author?.user?.login ?? commit.author?.name ?? null,
    })),
    checks,
    passed: checks.filter((check) => check.state === "pass").length,
    reviews: pull.reviews.nodes.map((review) => ({
      author: review.author?.login ?? null,
      state: REVIEW_LABELS.get(review.state) ?? review.state,
      body: review.body,
      at: review.submittedAt === null ? null : Date.parse(review.submittedAt),
    })),
  }
}

export type PullDetail = ReturnType<typeof pullDetail>
