import type { HubAutomation } from "./automations.ts"
import { githubPull, type PullState } from "./github-pull.ts"
import {
  ghFailed,
  type GitHubState,
  NO_ANSWER,
  PROGRESS_LABELS,
  type PullDetail,
  pullState,
  reply,
  repositoryQuery,
} from "./pulls.ts"
import { pullTask } from "./start.ts"
import { sameSession, type SessionRef, type VibestSession } from "./vibest-model.ts"
import { holding, ownsWorktree, trimmed } from "./worktrees.ts"

export interface Errand {
  readonly label: string
  readonly about: string
  readonly branch: string | null
  readonly words: string
  readonly task: string
  readonly name: string
}

export interface BranchPull {
  readonly number: number
  readonly title: string
  readonly url: string
  readonly state: PullState
  readonly tip: string
}

export const branchQuery = (repository: string, branch: string): string =>
  `query { ${repositoryQuery(
    repository,
    0,
    `pullRequests(headRefName: ${JSON.stringify(branch)}, first: 10, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number title url state isDraft headRefOid isCrossRepository } }`,
  )} }`

interface BranchReply {
  readonly number: number
  readonly title?: string
  readonly url: string
  readonly state: GitHubState
  readonly isDraft: boolean
  readonly headRefOid: string
  readonly isCrossRepository: boolean
}

export const branchPull = (json: string): BranchPull | null => {
  const { nodes } = reply<{ r0: { pullRequests: { nodes: readonly BranchReply[] } } }>(json).r0.pullRequests
  const pull = nodes.find((each) => !each.isCrossRepository)

  return pull
    ? {
        number: pull.number,
        title: pull.title ?? "",
        url: pull.url,
        state: pullState(pull.state, pull.isDraft),
        tip: pull.headRefOid,
      }
    : null
}

export const baseName = (base: string): string => base.replace(/^origin\//, "")

export interface Changed {
  readonly machine: string
  readonly folder: string
  readonly hasOthers: boolean
  readonly branch: string | null
  readonly tip: string
  readonly base: string | null
  readonly hasChanges: boolean
  readonly hasCommits: boolean
  readonly unpushed: boolean
  readonly canOpen: boolean
  readonly pull: BranchPull | null
}

export type ChangesNext =
  | { readonly kind: "ask"; readonly errand: Errand }
  | { readonly kind: "show"; readonly pull: BranchPull }

const COMMIT_PUSH_OPEN = "Commit, push and open a pull request"
const PUSH_OPEN = "Push and open a pull request"

const ON_A_NEW_BRANCH = new Map([
  [COMMIT_PUSH_OPEN, "Commit on a new branch, push it and open a pull request"],
  [PUSH_OPEN, "Put the commits on a new branch, push it and open a pull request"],
])

const isOpen = (state: PullState): boolean => state === "open" || state === "draft"

const changesLabel = (changed: Changed, open: BranchPull | null): string | null => {
  const opens = changed.canOpen && open === null

  if (changed.hasChanges) return opens ? COMMIT_PUSH_OPEN : "Commit and push"

  if (opens) return changed.hasCommits && changed.pull?.tip !== changed.tip ? PUSH_OPEN : null

  return changed.unpushed ? "Push" : null
}

export const changesNext = (changed: Changed): ChangesNext | null => {
  const { machine, folder, branch, base, pull } = changed
  const open = pull && isOpen(pull.state) ? pull : null
  const label = changesLabel(changed, open)

  if (label === null) return open && { kind: "show", pull: open }

  const hasOwn = branch !== null && (base === null || baseName(base) !== branch)
  const last = trimmed(folder).split("/").at(-1) || folder
  const what = (hasOwn ? undefined : ON_A_NEW_BRANCH.get(label)) ?? label
  const words = changed.hasOthers ? `${what} in ${last}.` : `${what}.`
  const place = branch === null ? folder : `${folder}, on the branch ${branch}`

  return {
    kind: "ask",
    errand: {
      label,
      about: `${machine} ${folder}`,
      branch,
      words,
      task: `${words}\nThe changes are in ${place}.\n`,
      name: branch ?? last,
    },
  }
}

export interface Act {
  readonly label: string
  readonly doing: string
  readonly failed: string
  readonly question: { readonly title: string; readonly detail: string } | null
  readonly mutation: string
}

export type PullNext =
  | { readonly kind: "do"; readonly act: Act }
  | { readonly kind: "ask"; readonly errand: Errand }
  | { readonly kind: "wait"; readonly why: string }

export const LOOKS = "GitHub looks whether it can be merged…"

export const nextQuery = (repository: string, number: number): string =>
  `query { ${repositoryQuery(
    repository,
    0,
    `viewerPermission squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed pullRequest(number: ${number}) { id headRefOid isCrossRepository mergeable mergeStateStatus reviewDecision }`,
  )} }`

interface NextRepository {
  readonly viewerPermission: string | null
  readonly squashMergeAllowed: boolean
  readonly mergeCommitAllowed: boolean
  readonly rebaseMergeAllowed: boolean
  readonly pullRequest: {
    readonly id: string
    readonly headRefOid: string
    readonly isCrossRepository: boolean
    readonly mergeable: string
    readonly mergeStateStatus: string
    readonly reviewDecision: string | null
  }
}

const CAN_WRITE = ["ADMIN", "MAINTAIN", "WRITE"]
const CAN_MERGE = ["CLEAN", "HAS_HOOKS", "UNSTABLE"]

const mergeWay = (now: NextRepository) => {
  if (!CAN_WRITE.includes(now.viewerPermission ?? "")) return null

  if (now.squashMergeAllowed) return { method: "SQUASH", commits: "as one commit" }

  if (now.mergeCommitAllowed) return { method: "MERGE", commits: "with a merge commit" }

  return now.rebaseMergeAllowed ? { method: "REBASE", commits: "with each of its commits" } : null
}

const ready = (id: string): Act => ({
  label: "Ready for review",
  doing: "Marking as ready…",
  failed: "Couldn't mark it as ready",
  question: null,
  mutation: `mutation { markPullRequestReadyForReview(input: {pullRequestId: ${JSON.stringify(id)}}) { clientMutationId } }`,
})

const merge = (now: NextRepository, pull: PullDetail): Act | null => {
  const way = mergeWay(now)
  const { id, headRefOid } = now.pullRequest

  return (
    way && {
      label: "Merge",
      doing: "Merging…",
      failed: "Couldn't merge",
      question: { title: `Merge #${pull.number}?`, detail: `${pull.title} goes into ${pull.base} ${way.commits}.` },
      mutation: `mutation { mergePullRequest(input: {pullRequestId: ${JSON.stringify(id)}, mergeMethod: ${way.method}, expectedHeadOid: ${JSON.stringify(headRefOid)}}) { clientMutationId } }`,
    }
  )
}

const wait = (why: string): PullNext => ({ kind: "wait", why })

const pullErrand = (now: NextRepository, pull: PullDetail, label: string, words: string): Errand => {
  const { name, words: task } = pullTask(pull.number, pull.title, pull.head)

  return {
    label,
    about: pull.url,
    branch: now.pullRequest.isCrossRepository ? null : pull.head,
    words,
    task: `${task}${words}\n`,
    name,
  }
}

const pullNext = (now: NextRepository, pull: PullDetail): PullNext | null => {
  if (!isOpen(pull.state)) return null

  const { id, headRefOid, mergeable, mergeStateStatus, reviewDecision } = now.pullRequest

  const ask = (label: string, words: string): PullNext => ({ kind: "ask", errand: pullErrand(now, pull, label, words) })

  if (mergeable === "CONFLICTING")
    return ask("Resolve the conflicts", `Resolve the conflicts with ${pull.base} of ${pull.url}`)

  const failing = pull.checks.filter((check) => check.state === "fail").map((check) => check.name)

  if (failing.length > 0)
    return ask("Fix the failing checks", `Fix the failing checks (${failing.join(", ")}) of ${pull.url}`)

  if (pull.state === "draft") return { kind: "do", act: ready(id) }

  if (pull.checks.some((check) => check.state === "pending")) return wait(PROGRESS_LABELS.checksRunning)

  const last = pull.commits.length < pull.commitCount ? undefined : pull.commits.at(-1)

  if (last && !headRefOid.startsWith(last.oid)) return wait(LOOKS)

  if (CAN_MERGE.includes(mergeStateStatus)) {
    const act = merge(now, pull)

    return act ? { kind: "do", act } : wait("Can be merged")
  }

  if (mergeStateStatus === "UNKNOWN") return wait(LOOKS)

  if (mergeStateStatus === "BEHIND") return wait("Behind its base branch")

  if (reviewDecision === "CHANGES_REQUESTED") return ask("Address the review", `Address the review of ${pull.url}`)

  return wait(
    reviewDecision === "REVIEW_REQUIRED" ? PROGRESS_LABELS.notReviewed : "Blocked by a rule of the repository",
  )
}

const follows = (url: string): string | null => {
  const pull = githubPull(url)

  return pull && `Follow ${pull.repository}#${pull.number}`
}

const pullFollow = (now: NextRepository, pull: PullDetail): Errand | null => {
  const name = follows(pull.url)

  if (!isOpen(pull.state) || name === null) return null

  return {
    ...pullErrand(
      now,
      pull,
      "Follow until merged",
      `Follow ${pull.url} until it is merged or closed: have a vibest automation named "${name}" watch its checks, conflicts and reviews, repair what you can and tell me what you cannot.`,
    ),
    about: `${pull.url} until merged`,
  }
}

export interface PullSteps {
  readonly next: PullNext | null
  readonly follow: Errand | null
  readonly isCrossRepository: boolean
}

export const pullSteps = (json: string, pull: PullDetail): PullSteps => {
  const now = reply<{ r0: NextRepository }>(json).r0

  return {
    next: pullNext(now, pull),
    follow: pullFollow(now, pull),
    isCrossRepository: now.pullRequest.isCrossRepository,
  }
}

export const isFollowed = (url: string, automations: readonly Pick<HubAutomation, "name" | "status">[]): boolean => {
  const name = follows(url)

  return name !== null && automations.some((each) => each.status === "active" && each.name === name)
}

export const ghRefused = (code: number, stderr: string, machine: string | null): string => {
  const what = ghFailed(code, stderr, machine)
  const why = /^gh: ([^]*)$/.exec(stderr.trim())?.[1]

  return why !== undefined && what === NO_ANSWER ? why : what
}

export const workerOf = (
  sessions: readonly VibestSession[],
  environmentId: string,
  worktrees: readonly string[],
  folder: string,
): VibestSession | null => {
  const isIn = ({ session }: VibestSession): boolean => holding(worktrees, session.directory) === folder
  const rank = (each: VibestSession): number => Number(each.address === null) * 2 + Number(!isIn(each))

  return (
    sessions
      .filter(
        (each) =>
          each.session.environmentId === environmentId && (isIn(each) || ownsWorktree(each.session.directory, folder)),
      )
      .sort((a, b) => rank(a) - rank(b))[0] ?? null
  )
}

export interface UnderWay {
  readonly about: string
  readonly session: SessionRef
  readonly begun: boolean
}

export const isBusy = (sessions: readonly VibestSession[], ref: SessionRef): boolean =>
  sessions.some((each) => sameSession(each.session, ref) && (each.status === "working" || each.status === "blocked"))

export const stillUnderWay = (errands: readonly UnderWay[], sessions: readonly VibestSession[]): UnderWay[] =>
  errands.flatMap((errand) => {
    const busy = isBusy(sessions, errand.session)

    return errand.begun && !busy ? [] : [{ ...errand, begun: errand.begun || busy }]
  })
