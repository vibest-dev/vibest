import { PULL_STATES, type PullState } from "./github-pull.ts"
import { type OwnerSession, soleTitle, type Worktree } from "./worktrees.ts"

export type Blocker = "checks" | "conflicts" | "changes"

export const BLOCKERS: readonly Blocker[] = ["checks", "conflicts", "changes"]

export const BLOCKER_LABELS = {
  checks: "Failing checks",
  conflicts: "Merge conflicts",
  changes: "Changes requested",
} as const satisfies Record<Blocker, string>

export type Progress = "checksRunning" | "checksPassed" | "notReviewed" | "approved"

export const PROGRESS_LABELS = {
  checksRunning: "Checks running",
  checksPassed: "Checks passed",
  notReviewed: "Not reviewed",
  approved: "Approved",
} as const satisfies Record<Progress, string>

export const isDone = (progress: Progress): boolean => progress === "checksPassed" || progress === "approved"

export type GitHubState = "OPEN" | "MERGED" | "CLOSED"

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
  readonly mergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN"
  readonly reviewDecision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null
  readonly commits?: { readonly nodes: readonly { commit: { statusCheckRollup: { state: string } | null } }[] }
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
  readonly branch: string
  readonly additions: number
  readonly deletions: number
  readonly updatedAt: number
  readonly blockers: readonly Blocker[]
  readonly progress: readonly Progress[]
  readonly agent: string | null
}

const ROW = "number title url state isDraft additions deletions updatedAt headRefName"

const STEPS = "mergeable reviewDecision commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }"

export const repositoryQuery = (name: string, index: number, fields: string) => {
  const [owner, repo] = name.split("/")

  return `r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { ${fields} }`
}

export type Connection = "open" | "merged" | "closed"

export const CONNECTIONS: readonly Connection[] = ["open", "merged", "closed"]

export const listQuery = (names: readonly string[], of: Connection): string => {
  const row = of === "open" ? `${ROW} ${STEPS}` : ROW
  const newest = `pullRequests(first: 100, states: ${of.toUpperCase()}, orderBy: {field: UPDATED_AT, direction: DESC}) { totalCount nodes { ${row} } }`

  return `query { ${names.map((name, i) => repositoryQuery(name, i, newest)).join(" ")} }`
}

export const pullState = (state: GitHubState, draft: boolean): PullState =>
  state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : draft ? "draft" : "open"

const checksOf = (pull: ListedPull): string | undefined => pull.commits?.nodes[0]?.commit.statusCheckRollup?.state

const progress = (pull: ListedPull): Progress[] => {
  if (pull.state !== "OPEN") return []

  const checks = checksOf(pull)

  return [
    ...(checks === "SUCCESS" ? (["checksPassed"] as const) : []),
    ...(checks === "PENDING" || checks === "EXPECTED" ? (["checksRunning"] as const) : []),
    ...(pull.reviewDecision === "APPROVED" ? (["approved"] as const) : []),
    ...(pull.reviewDecision === "REVIEW_REQUIRED" ? (["notReviewed"] as const) : []),
  ]
}

const blockers = (pull: ListedPull): Blocker[] => {
  if (pull.state !== "OPEN") return []

  const checks = checksOf(pull)

  return [
    ...(checks === "FAILURE" || checks === "ERROR" ? (["checks"] as const) : []),
    ...(pull.mergeable === "CONFLICTING" ? (["conflicts"] as const) : []),
    ...(pull.reviewDecision === "CHANGES_REQUESTED" ? (["changes"] as const) : []),
  ]
}

export const reply = <T>(json: string): T => {
  const parsed: { data: T; errors?: readonly { message: string }[] } = JSON.parse(json)

  if (parsed.errors?.length) throw new Error(parsed.errors[0]!.message)

  return parsed.data
}

export interface Loaded {
  readonly loaded: number
  readonly total: number
}

export type PullTotals = Readonly<Record<Connection, Loaded>>

export interface PullList {
  readonly rows: readonly PullRow[]
  readonly totals: PullTotals
}

const NONE: Loaded = { loaded: 0, total: 0 }

export const NO_PULLS: PullList = { rows: [], totals: { open: NONE, merged: NONE, closed: NONE } }

const connectionOf = (state: PullState): Connection => (state === "draft" ? "open" : state)

export const pullRows = (
  json: string,
  repos: readonly GitHubRepository[],
  owners: readonly OwnerSession[],
  of: Connection,
  known: PullList,
): PullList => {
  const data = reply<Record<string, { pullRequests: { totalCount: number; nodes: ListedPull[] } }>>(json)

  const pages = repos.map((_, index) => data[`r${index}`]!.pullRequests)

  const rows = repos.flatMap(({ name, worktrees }, index) => {
    const agent = (branch: string) => {
      const tree = worktrees.find((w) => w.branch === branch)

      return tree ? soleTitle(owners, tree.path) : null
    }

    return pages[index]!.nodes.map((pull): PullRow => ({
      url: pull.url,
      repository: name,
      number: pull.number,
      title: pull.title,
      state: pullState(pull.state, pull.isDraft),
      branch: pull.headRefName,
      additions: pull.additions,
      deletions: pull.deletions,
      updatedAt: Date.parse(pull.updatedAt),
      blockers: blockers(pull),
      progress: progress(pull),
      agent: agent(pull.headRefName),
    }))
  })

  const fresh = new Set(rows.map((row) => row.url))
  const kept = known.rows.filter((row) => connectionOf(row.state) !== of && !fresh.has(row.url))
  const total = pages.reduce((n, page) => n + page.totalCount, 0)

  return { rows: [...kept, ...rows], totals: { ...known.totals, [of]: { loaded: rows.length, total } } }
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
  readonly count: string
  readonly folded: boolean
}

export interface Folds {
  readonly expanded: ReadonlySet<PullState>
  readonly search: ReadonlySet<PullState>
}

export const filtering = ({ query, states, blockers, agents }: PullFilter): boolean =>
  query.trim() !== "" || states.size + blockers.size + agents.size > 0

const truncated = ({ loaded, total }: Loaded): boolean => loaded < total

const groupCount = (state: PullState, shown: number, totals: PullTotals, filtered: boolean): string => {
  const page = totals[connectionOf(state)]

  if (filtered || !truncated(page)) return String(shown)

  return state === "open" || state === "draft" ? `${shown}+` : `${shown} of ${page.total}`
}

export const searchedNote = (totals: PullTotals): string => {
  const cut = CONNECTIONS.flatMap((c) => (truncated(totals[c]) ? [`${totals[c].loaded} ${c}`] : []))

  return cut.length ? `Only the newest ${cut.join(", ")} pull requests were searched.` : ""
}

export const toggleFold = (
  folds: { expanded: Set<PullState>; search: Set<PullState> },
  searching: boolean,
  state: PullState,
) => {
  const set = searching ? folds.search : folds.expanded

  if (!set.delete(state)) set.add(state)
}

export const keepAvailable = (selected: Set<string>, available: readonly string[]): void => {
  for (const value of selected) if (!available.includes(value)) selected.delete(value)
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

export const pullGroups = (list: PullList, filter: PullFilter, folds: Folds): PullGroup[] => {
  const shown = list.rows.filter((row) => matches(row, filter)).sort((a, b) => b.updatedAt - a.updatedAt)
  const searching = filter.query.trim() !== ""
  const filtered = filtering(filter)

  return PULL_STATES.flatMap((state): PullGroup[] => {
    const rows = shown.filter((row) => row.state === state)
    const folded = searching ? folds.search.has(state) : !folds.expanded.has(state)

    return rows.length ? [{ state, rows, count: groupCount(state, rows.length, list.totals, filtered), folded }] : []
  })
}

export const shownOf = (shown: number, total: number, noun: string): string =>
  shown < total ? `Showing the first ${shown} of ${total} ${noun}.` : ""

export const pullAgents = (rows: readonly PullRow[]): string[] =>
  [...new Set(rows.flatMap((row) => (row.agent === null ? [] : [row.agent])))].sort()

export const countsDropped = (room: number, wide: number, counts: readonly number[]): number => {
  let dropped = 0
  let left = wide

  while (dropped < counts.length && left > room) left -= counts[dropped++]!

  return dropped
}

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
  `query { ${repositoryQuery(
    name,
    0,
    `pullRequest(number: ${number}) {
      number title url state isDraft body author { login } headRefName baseRefName additions deletions
      files(first: 100) { totalCount nodes { path additions deletions } }
      commits(first: 100) { totalCount nodes { commit { abbreviatedOid messageHeadline committedDate author { name user { login } } } } }
      tip: commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { totalCount nodes {
        __typename ... on CheckRun { name conclusion } ... on StatusContext { context state }
      } } } } } }
      reviews(first: 100) { totalCount nodes { author { login } state body submittedAt } }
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
  readonly files: { totalCount: number; nodes: { path: string; additions: number; deletions: number }[] }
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
  readonly tip: {
    nodes: { commit: { statusCheckRollup: { contexts: { totalCount: number; nodes: CheckNode[] } } | null } }[]
  }
  readonly reviews: {
    totalCount: number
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

  const contexts = pull.tip.nodes[0]?.commit.statusCheckRollup?.contexts

  const checks = (contexts?.nodes ?? []).map((node) => ({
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
    fileCount: pull.files.totalCount,
    commitCount: pull.commits.totalCount,
    commits: pull.commits.nodes.map(({ commit }) => ({
      oid: commit.abbreviatedOid,
      headline: commit.messageHeadline,
      at: Date.parse(commit.committedDate),
      author: commit.author?.user?.login ?? commit.author?.name ?? null,
    })),
    checks,
    checkCount: contexts?.totalCount ?? 0,
    passed: checks.filter((check) => check.state === "pass").length,
    reviewCount: pull.reviews.totalCount,
    reviews: pull.reviews.nodes.map((review) => ({
      author: review.author?.login ?? null,
      state: REVIEW_LABELS.get(review.state) ?? review.state,
      body: review.body,
      at: review.submittedAt === null ? null : Date.parse(review.submittedAt),
    })),
  }
}

export type PullDetail = ReturnType<typeof pullDetail>

const OFFLINE = "Offline"

export const NO_ANSWER = "GitHub did not answer"

const AWAY = /is unreachable|still connecting to|lost the line to|didn't answer within|needs a login/i

const CORE_GONE = /lost the core|no reply from core|the core (stopped|restarted)/i

const install = (machine: string | null): string => `Install the GitHub CLI on ${machine ?? "this computer"}`

export const ghNotStarted = (error: string, machine: string | null): string => {
  if (AWAY.test(error) || CORE_GONE.test(error)) return OFFLINE

  return /no such file|not found|not installed|enoent/i.test(error) ? install(machine) : NO_ANSWER
}

export const ghFailed = (code: number, stderr: string, machine: string | null): string => {
  if (code === 127) return install(machine)

  if (code === 4 || /gh auth login|HTTP 401|bad credentials/i.test(stderr))
    return `Run gh auth login on ${machine ?? "this computer"}`

  return /error connecting|dial tcp|no such host|network is unreachable/i.test(stderr) ? OFFLINE : NO_ANSWER
}
