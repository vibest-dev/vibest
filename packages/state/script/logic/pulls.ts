import { githubPull, githubRepositories, pullColor, type PullState } from "../../src/github-pull.ts"
import {
  detailQuery,
  ghFailed,
  ghNotStarted,
  type GitHubRepository,
  listQuery,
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

const listed = {
  data: {
    r0: {
      open: {
        totalCount: 2,
        nodes: [pull, { ...pull, ...quiet, number: 13, title: "Try a new cart", isDraft: true }],
      },
      merged: {
        totalCount: 640,
        nodes: [{ ...pull, ...quiet, number: 8, state: "MERGED", updatedAt: "2026-02-04T12:00:00Z" }],
      },
      closed: { totalCount: 0, nodes: [] },
    },
  },
}

const repos: readonly GitHubRepository[] = [
  { name: "shop/web", worktrees: [{ path: "/trees/42", branch: "fix/cart", head: "2222222" }] },
]

const owners: readonly OwnerSession[] = [{ sessionId: "ses_cart", directory: "/trees/42", title: "Fix cart totals" }]
const list = pullRows(JSON.stringify(listed), repos, owners)

const withoutProgress = ({ rows, totals }: PullList) => ({
  rows: rows.map((row) => ({ ...row, progress: undefined })),
  totals,
})

const asked = answers("listQuery", (i: { repositories: readonly string[] }) => listQuery(i.repositories))

const askedOne = answers("detailQuery", (i: { repository: string; number: number }) =>
  detailQuery(i.repository, i.number),
)

const rows = answers(
  "pullRows",
  (i: { reply: typeof listed; repositories: readonly GitHubRepository[]; owners: readonly OwnerSession[] }) =>
    withoutProgress(pullRows(JSON.stringify(i.reply), i.repositories, i.owners)),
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
  asked("the pull requests of every repository are read with one question to GitHub", {
    repositories: ["shop/web", "shop/api"],
  }),
  askedOne("the page of a pull request is read with another", { repository: "shop/web", number: 25 }),
  rows("a row says what blocks the pull request and which agent works on its branch", {
    reply: listed,
    repositories: repos,
    owners,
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
  notStarted("the machine does not answer", { error: "connection closed", machine: "mini" }),
  failed("the shell of the machine does not know gh", { code: 127, stderr: "", machine: "mini" }),
  failed("gh is not signed in", { code: 4, stderr: "To get started, please run: gh auth login", machine: null }),
  failed("GitHub cannot be reached", { code: 1, stderr: "error connecting to api.github.com", machine: "mini" }),
]
