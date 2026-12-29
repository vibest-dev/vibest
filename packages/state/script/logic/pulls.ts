import { githubPull, githubRepositories, pullColor, type PullState } from "../../src/github-pull.ts"
import {
  type Connection,
  detailQuery,
  ghFailed,
  ghNotStarted,
  type GitHubRepository,
  listQuery,
  NO_PULLS,
  pullAgents,
  pullDetail,
  pullGroups,
  type PullList,
  pullRows,
  type PullTotals,
  searchedNote,
  shownOf,
} from "../../src/pulls.ts"
import type { OwnerSession } from "../../src/worktrees.ts"
import { answers } from "./case.ts"

const link = answers("githubPull", (i: { url: string }) => githubPull(i.url))

const color = answers("pullColor", (i: { state: PullState }) =>
  pullColor({ ansi1: "ansi1", ansi2: "ansi2", ansi5: "ansi5", muted: "muted" }, i.state),
)

const repositories = answers(
  "githubRepositories",
  (i: { repositories: readonly { readonly path: string; readonly identity: string | null }[] }) =>
    githubRepositories(i.repositories),
)

const pull = {
  number: 12,
  title: "Include discounts",
  url: "https://github.com/shop/web/pull/12",
  state: "OPEN",
  isDraft: false,
  additions: 13,
  deletions: 5,
  updatedAt: "2026-02-03T12:00:00Z",
  headRefName: "fix/cart",
  mergeable: "CONFLICTING",
  reviewDecision: "CHANGES_REQUESTED",
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
}

const quiet = { headRefName: "other", mergeable: "MERGEABLE", reviewDecision: "APPROVED", commits: { nodes: [] } }

const replied = (totalCount: number, nodes: readonly (typeof pull | (typeof pull & typeof quiet))[]) => ({
  data: { r0: { pullRequests: { totalCount, nodes } } },
})

const at = (number: number) => ({ number, url: `https://github.com/shop/web/pull/${number}` })
const draft = { ...pull, ...quiet, ...at(13), title: "Try a new cart", isDraft: true }
const merged = { ...pull, ...quiet, ...at(8), state: "MERGED", updatedAt: "2026-02-04T12:00:00Z" }
const openReply = replied(2, [pull, draft])
const mergedReply = replied(640, [merged])

const repos: readonly GitHubRepository[] = [
  { name: "shop/web", worktrees: [{ path: "/trees/42", branch: "fix/cart", head: "2222222" }] },
]

const owners: readonly OwnerSession[] = [{ sessionId: "ses_cart", directory: "/trees/42", title: "Fix cart totals" }]
const openList = pullRows(JSON.stringify(openReply), repos, owners, "open", NO_PULLS)
const list = pullRows(JSON.stringify(mergedReply), repos, owners, "merged", openList)

const withoutProgress = ({ rows, totals }: PullList) => ({
  rows: rows.map((row) => ({ ...row, branch: undefined, progress: undefined })),
  totals,
})

const asked = answers("listQuery", (i: { repositories: readonly string[]; of: Connection }) =>
  listQuery(i.repositories, i.of),
)

const askedOne = answers("detailQuery", (i: { repository: string; number: number }) =>
  detailQuery(i.repository, i.number),
)

interface RowsInput {
  readonly reply: typeof openReply
  readonly repositories: readonly GitHubRepository[]
  readonly owners: readonly OwnerSession[]
  readonly of: Connection
  readonly known: PullList
}

const rows = answers("pullRows", (i: RowsInput) =>
  withoutProgress(pullRows(JSON.stringify(i.reply), i.repositories, i.owners, i.of, i.known)),
)

interface GroupsInput {
  readonly list: PullList
  readonly query: string
  readonly states: readonly PullState[]
  readonly blockers: readonly string[]
  readonly agents: readonly string[]
  readonly expanded: readonly PullState[]
  readonly foldedInSearch: readonly PullState[]
}

const groups = answers("pullGroups", (i: GroupsInput) =>
  pullGroups(
    i.list,
    { query: i.query, states: new Set(i.states), blockers: new Set(i.blockers), agents: new Set(i.agents) },
    { expanded: new Set(i.expanded), search: new Set(i.foldedInSearch) },
  ).map((group) => ({ ...group, rows: group.rows.map((row) => row.number) })),
)

const plain: GroupsInput = {
  list,
  query: "",
  states: [],
  blockers: [],
  agents: [],
  expanded: [],
  foldedInSearch: [],
}

const note = answers("searchedNote", (i: { totals: PullTotals }) => searchedNote(i.totals))

const first = answers("shownOf", (i: { shown: number; total: number; noun: string }) =>
  shownOf(i.shown, i.total, i.noun),
)

const agents = answers("pullAgents", (i: { list: PullList }) => pullAgents(i.list.rows))

const page = {
  data: {
    r0: {
      pullRequest: {
        number: 25,
        title: "Draw the tab close control as an icon",
        url: "https://github.com/shop/web/pull/25",
        state: "MERGED",
        isDraft: false,
        body: "The close control is an icon.",
        author: { login: "sam" },
        headRefName: "tab-close",
        baseRefName: "main",
        additions: 137,
        deletions: 31,
        files: { totalCount: 240, nodes: [{ path: "app/view.go", additions: 35, deletions: 26 }] },
        commits: {
          totalCount: 1,
          nodes: [
            {
              commit: {
                abbreviatedOid: "abc1234",
                messageHeadline: "Draw the icon",
                committedDate: "2026-02-01T00:00:00Z",
                author: { name: "Sam", user: null },
              },
            },
          ],
        },
        tip: {
          nodes: [
            {
              commit: {
                statusCheckRollup: {
                  contexts: {
                    totalCount: 3,
                    nodes: [
                      { __typename: "CheckRun", name: "test", conclusion: "SUCCESS" },
                      { __typename: "CheckRun", name: "lint", conclusion: null },
                      { __typename: "StatusContext", context: "ci/e2e", state: "FAILURE" },
                    ],
                  },
                },
              },
            },
          ],
        },
        reviews: {
          totalCount: 1,
          nodes: [
            { author: { login: "kim" }, state: "CHANGES_REQUESTED", body: "", submittedAt: "2026-02-02T00:00:00Z" },
          ],
        },
      },
    },
  },
}

const detail = answers("pullDetail", (i: { reply: typeof page }) => pullDetail(JSON.stringify(i.reply)))

const notStarted = answers("ghNotStarted", (i: { error: string; machine: string | null }) =>
  ghNotStarted(i.error, i.machine),
)

const failed = answers("ghFailed", (i: { code: number; stderr: string; machine: string | null }) =>
  ghFailed(i.code, i.stderr, i.machine),
)

export const pulls = () => [
  link("a link to a pull request opens in the app", { url: "https://github.com/Shop/web/pull/25/files" }),
  link("another link does not", { url: "https://github.com/Shop/web/issues/25" }),
  color("an open pull request is green", { state: "open" }),
  color("a draft is muted", { state: "draft" }),
  color("a merged one is purple", { state: "merged" }),
  color("a closed one is red", { state: "closed" }),
  repositories("only repositories on GitHub have pull requests", {
    repositories: [
      { path: "/repo", identity: "github.com/shop/web" },
      { path: "/lab", identity: "gitlab.com/shop/lab" },
      { path: "/local", identity: null },
    ],
  }),
  asked("the open pull requests of every repository are read with one question to GitHub", {
    repositories: ["shop/web", "shop/api"],
    of: "open",
  }),
  asked("the merged ones are read with another", { repositories: ["shop/web"], of: "merged" }),
  askedOne("the page of a pull request is read with another", { repository: "shop/web", number: 25 }),
  rows("a row says what blocks the pull request and which agent works on its branch", {
    reply: openReply,
    repositories: repos,
    owners,
    of: "open",
    known: NO_PULLS,
  }),
  rows("the merged ones join the open ones, and one that was open until now is there once", {
    reply: replied(641, [{ ...pull, state: "MERGED" }, merged]),
    repositories: repos,
    owners,
    of: "merged",
    known: openList,
  }),
  groups("open, draft, merged and closed, folded until opened, without empty groups", plain),
  groups("an opened group stays open and says how many of all it shows", { ...plain, expanded: ["merged"] }),
  groups("a search opens every group", { ...plain, query: "discounts" }),
  groups("a search folds its groups apart from the normal ones", {
    ...plain,
    query: "discounts",
    expanded: ["open"],
    foldedInSearch: ["open"],
  }),
  groups("a search for a number finds the numbers that start with it", { ...plain, query: "#1" }),
  groups("a filter by status, blocker and agent keeps what matches all of them", {
    ...plain,
    states: ["open", "draft"],
    blockers: ["conflicts"],
    agents: ["Fix cart totals"],
  }),
  note("a search says when GitHub returned only the newest", { totals: list.totals }),
  first("a list that GitHub cut says so", { shown: 100, total: 240, noun: "files" }),
  first("a whole list says nothing", { shown: 3, total: 3, noun: "files" }),
  agents("the agent filter offers the agents that have a pull request", { list }),
  detail("the page of a pull request: checks as passed, failed or running, reviews in words", { reply: page }),
  notStarted("gh is not there", { error: "No such file or directory (os error 2)", machine: null }),
  notStarted("the machine is away", {
    error: "mini is unreachable: ssh: connect to host mini port 22: Operation timed out",
    machine: "mini",
  }),
  notStarted("the line to the machine is lost while gh runs", {
    error: "lost the line to mini during the call",
    machine: "mini",
  }),
  notStarted("the core of this computer goes away", { error: "machine.exec: lost the core", machine: null }),
  notStarted("gh waited too long for GitHub, as the desktop says it", {
    error: "The program took more than 60 seconds",
    machine: null,
  }),
  notStarted("gh waited too long for GitHub, as Herdr says it", {
    error: "Error: gh took longer than 15 s and was stopped",
    machine: null,
  }),
  notStarted("gh waited too long for GitHub on a machine, as Herdr says it", {
    error: "Error: gh took longer than 15 s on mini and was stopped",
    machine: "mini",
  }),
  notStarted("only words of a lost connection mean offline", { error: "The program did not run", machine: null }),
  failed("the shell of the machine does not know gh", { code: 127, stderr: "", machine: "mini" }),
  failed("gh is not signed in", { code: 4, stderr: "To get started, please run: gh auth login", machine: null }),
  failed("GitHub cannot be reached", { code: 1, stderr: "error connecting to api.github.com", machine: "mini" }),
  failed("GitHub gave up on the question", { code: 1, stderr: "gh: HTTP 502", machine: null }),
]
