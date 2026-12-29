import { expect, it } from "vitest"

import { issueOf, LOCAL, MINI, type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import {
  artifactHeading,
  boardColumns,
  bringColumn,
  ISSUE_PAGE_SIZE,
  IssueDetails,
  type IssueFilter,
  type IssueLinks,
  issueParts,
  issueResults,
  issuesViewFor,
  openGroupIndex,
  wholeColumns,
} from "../src/issues.ts"
import { openIssueCount } from "../src/project-focus.ts"
import { sessionKey, type VibestSession } from "../src/vibest-model.ts"
import { emptyState } from "../src/watch-state.ts"

const makeSession = (overrides: SessionFields = {}): VibestSession =>
  sessionOf({
    sessionId: "ses_1",
    projectId: "prj_1",
    environmentId: LOCAL,
    parentSessionId: null,
    title: "Coordinator",
    agent: "coordinator",
    harness: "pi",
    status: "working",
    branch: "main",
    address: "t1",
    activeAt: 1000,
    to: [],
    ...overrides,
  })

const links: IssueLinks = { live: new Map(), past: new Map(), headings: new Map() }
const filter: IssueFilter = { query: "", statuses: new Set(), flipped: new Set(), view: "list" }

const issue = issueOf(4, "todo", { title: "Old" })

it("groups issues by vibest status order, puts waiting agents and newest changes first, and counts open ones", () => {
  const waiting = makeSession({ sessionId: "ses_wait", status: "blocked", title: "Needs review" })

  const issues = [
    issueOf(1, "done", { updatedAt: 100 }),
    issueOf(2, "backlog", { updatedAt: 100 }),
    issueOf(3, "in_review", { updatedAt: 100 }),
    issueOf(8, "in_progress", { updatedAt: 300 }),
    issueOf(5, "blocked", { updatedAt: 100 }),
    issueOf(6, "todo", { updatedAt: 100 }),
    issueOf(7, "canceled", { updatedAt: 100 }),
    issueOf(4, "in_progress", { updatedAt: 200, sessions: [waiting.session] }),
  ]

  const live = new Map([[sessionKey(waiting.session), waiting]])

  expect(
    issueResults(issues, { ...links, live }, filter).groups.map(
      (g) => `${g.status}:${g.folded ? `${g.count} folded` : g.rows.map((t) => t.issue.number).join(",")}`,
    ),
  ).toEqual([
    "in_review:3",
    "blocked:5",
    "in_progress:4,8",
    "todo:6",
    "backlog:2",
    "done:1 folded",
    "canceled:1 folded",
  ])
  expect(openIssueCount(issues)).toBe(6)
})

it("unfolds a closed group in the list when clicked and paginates closed rows twenty at a time", () => {
  const closed = Array.from({ length: ISSUE_PAGE_SIZE + 5 }, (_, index) =>
    issueOf(index + 1, "done", { updatedAt: 1000 + index }),
  )

  const firstPage = issueResults(closed, links, { ...filter, flipped: new Set(["done"]) }).groups[0]!

  expect(firstPage.folded).toBe(false)
  expect(firstPage.count).toBe(ISSUE_PAGE_SIZE + 5)
  expect(firstPage.rows).toHaveLength(ISSUE_PAGE_SIZE)

  const secondPage = issueResults(closed, links, {
    ...filter,
    flipped: new Set(["done"]),
    more: new Map([["done", 1]]),
  }).groups[0]!

  expect(secondPage.rows).toHaveLength(ISSUE_PAGE_SIZE + 5)
})

it("summarizes active agents, file/link counts, best pull request, and wantsAgent", () => {
  const waiting = makeSession({ sessionId: "ses_1", status: "blocked", title: "Blocked", activeAt: 100 })
  const working1 = makeSession({ sessionId: "ses_2", status: "working", title: "Build 1", activeAt: 300 })
  const working2 = makeSession({ sessionId: "ses_3", status: "working", title: "Build 2", activeAt: 200 })
  const working3 = makeSession({ sessionId: "ses_4", status: "working", title: "Build 3", activeAt: 150 })
  const idle = makeSession({ sessionId: "ses_5", status: "idle", title: "Idle", activeAt: 500 })
  const openPr = "https://github.com/vibest-dev/vibest/pull/12"
  const mergedPr = "https://github.com/vibest-dev/vibest/pull/99"

  const live = new Map([waiting, working1, working2, working3, idle].map((s) => [sessionKey(s.session), s]))

  const pulls = [
    {
      url: openPr,
      repository: "vibest-dev/vibest",
      number: 12,
      title: "Open fix",
      state: "open" as const,
      branch: "fix/a",
      additions: 1,
      deletions: 0,
      updatedAt: 1000,
      blockers: [],
      progress: [],
      agent: null,
    },
    {
      url: mergedPr,
      repository: "vibest-dev/vibest",
      number: 99,
      title: "Older merged",
      state: "merged" as const,
      branch: "fix/b",
      additions: 1,
      deletions: 0,
      updatedAt: 900,
      blockers: [],
      progress: [],
      agent: null,
    },
  ]

  const busy = issueOf(1, "in_review", {
    sessions: [idle.session, working3.session, working1.session, waiting.session, working2.session],
    artifacts: ["artifacts/spec.md", "https://example.com/notes", mergedPr, openPr],
  })

  const fresh = issueOf(2, "todo")
  const finished = issueOf(3, "done")

  const { groups } = issueResults(
    [busy, fresh, finished],
    { ...links, live, pulls },
    {
      ...filter,
      flipped: new Set(["done"]),
    },
  )

  const busyRow = groups[0]!.rows[0]!

  expect(busyRow.number).toEqual({ value: "I-1", matches: [] })
  expect(busyRow.agents.map((s) => s.session.sessionId)).toEqual(["ses_1", "ses_2", "ses_3"])
  expect(busyRow.moreAgents).toBe(1)
  expect(busyRow.files).toBe(1)
  expect(busyRow.links).toBe(1)
  expect(busyRow.pull?.number).toBe(12)
  expect(busyRow.morePulls).toBe(1)
  expect(busyRow.wantsAgent).toBe(false)
  expect(groups[1]!.rows[0]!.wantsAgent).toBe(true)
  expect(groups[2]!.rows[0]!.wantsAgent).toBe(false)
})

it("searches by number, title, files, pull requests, and agent names with match ranking", () => {
  const live = makeSession({ sessionId: "ses_1", title: "Panel worker" })

  const issues = [
    issueOf(12, "todo", { title: "Unrelated" }),
    issueOf(120, "todo", { title: "Unrelated prefix" }),
    issueOf(3, "todo", { title: "Fix panel" }),
    issueOf(4, "todo", {
      title: "Other",
      artifacts: ["artifacts/panel-spec.md", "https://github.com/acme/web/pull/77"],
      sessions: [live.session],
    }),
  ]

  const byNumber = issueResults(issues, links, { ...filter, query: "I-12" })

  expect(byNumber.groups[0]!.rows.map((r) => [r.issue.number, r.number.matches])).toEqual([
    [12, [{ start: 2, end: 4 }]],
    [120, [{ start: 2, end: 4 }]],
  ])

  const byWord = issueResults(
    issues,
    { ...links, live: new Map([[sessionKey(live.session), live]]) },
    {
      ...filter,
      query: "panel",
    },
  )

  expect(byWord.hits.map((h) => h.number)).toEqual([3, 4])
  expect(byWord.groups[0]!.rows[0]!.title.matches).toEqual([{ start: 4, end: 9 }])
  expect(byWord.groups[0]!.rows[1]!.found).toEqual({
    place: "file",
    text: { value: "artifacts/panel-spec.md", matches: [{ start: 10, end: 15 }] },
    more: 1,
  })
})

it("opens a closed group that the filter asks for, until a click folds it", () => {
  const issues = [issueOf(1, "todo"), issueOf(2, "done")]
  const closed: IssueFilter = { ...filter, statuses: new Set(["done"]) }

  expect(issueResults(issues, links, closed).groups.map((g) => [g.status, g.folded, g.rows.length])).toEqual([
    ["done", false, 1],
  ])
  expect(issueResults(issues, links, { ...closed, flipped: new Set(["done"]) }).groups[0]?.folded).toBe(true)
})

it("lets a search fold its matches without changing the folds used outside search", () => {
  const issues = [issueOf(1, "done")]
  const flipped = new Set<string>()
  const search = { ...filter, query: "issue", flipped }
  const done = issueResults(issues, links, search).groups[0]!

  expect(done.folded).toBe(false)
  flipped.add(done.key)
  const collapsed = issueResults(issues, links, search)
  expect(collapsed.groups[0]?.folded).toBe(true)
  expect(collapsed.hits).toEqual([])
  expect(issueResults(issues, links, filter).groups[0]?.folded).toBe(true)
})

it("fits whole columns, partitions board columns into visible and away, and slides cleanly", () => {
  expect(wholeColumns(200, 240, 8)).toBe(1)
  expect(wholeColumns(488, 240, 8)).toBe(2)
  expect(wholeColumns(736, 240, 8)).toBe(3)
  expect(issuesViewFor(1, "board", "board")).toBe("list")
  expect(issuesViewFor(2, null, "board")).toBe("list")
  expect(issuesViewFor(2, "board", "list")).toBe("board")
  expect(issuesViewFor(3, "list", "board")).toBe("board")

  const issues = [issueOf(1, "in_review"), issueOf(2, "in_progress"), issueOf(3, "todo"), issueOf(4, "done")]
  const { groups } = issueResults(issues, links, { ...filter, view: "board" })

  expect(groups.map((g) => [g.status, g.folded])).toEqual([
    ["in_review", false],
    ["in_progress", false],
    ["todo", false],
    ["done", true],
  ])

  const slice = boardColumns(groups, 0, 2)

  expect(slice.visible.map((g) => g.status)).toEqual(["in_review", "in_progress"])
  expect(slice.away.map((g) => g.status)).toEqual(["todo", "done"])
  expect(openGroupIndex(groups, "todo")).toBe(2)
  expect(bringColumn(0, 2, 2)).toBe(1)
  expect(bringColumn(1, 0, 2)).toBe(0)
})

it("limits reads to changed issues and the past session that changed, including while Issues was closed", () => {
  const stopped = makeSession({ environmentId: MINI, title: "Reviewer", state: "stopped", address: null }).session
  const key = sessionKey(stopped)
  const other = makeSession({ environmentId: MINI, sessionId: "ses_2", state: "stopped", address: null }).session
  const linked = { ...issue, sessions: [stopped], artifacts: ["artifacts/note.md"] }
  const second = issueOf(5, "todo", { sessions: [other], artifacts: ["artifacts/other.md"] })
  const issues = [linked, second]
  const details = new IssueDetails()
  const single = new Map([[key, stopped]])
  const none = { sessions: new Map(), files: new Set() }
  const state = emptyState("")

  details.setSessions(state)
  expect(details.reads(issues, filter)).toEqual({
    sessions: new Map([
      [key, stopped],
      [sessionKey(other), other],
    ]),
    files: new Set(["note.md", "other.md"]),
  })
  details.past.set(key, stopped)
  details.headings.set("note.md", "Draft")
  details.setSessions({ ...state, sessions: [makeSession({ environmentId: MINI, sessionId: "ses_3" })] })
  expect(details.reads(issues, filter)).toEqual(none)

  const updated = { ...linked, updatedAt: linked.updatedAt + 1 }
  expect(details.reads([updated, second], filter)).toEqual({ sessions: single, files: new Set(["note.md"]) })
  details.headings.set("note.md", "Ready")
  details.setSessions({ ...state, pastSessionEvents: { [key]: "evt_archive" } })
  expect(details.reads([updated, second], filter)).toEqual({ sessions: single, files: new Set() })
  details.past.set(key, { title: stopped.title, state: "archived" })
  details.setSessions({ ...state, pastSessionEvents: { [key]: "evt_archive", "other:ses_1": "evt_other" } })
  expect(details.reads([updated, second], filter)).toEqual(none)
})

it("refreshes visible headings on reselect or focus, not redraw", () => {
  const issues = [
    { ...issue, artifacts: ["artifacts/note.md"] },
    issueOf(5, "done", { artifacts: ["artifacts/closed.md"] }),
  ]

  const details = new IssueDetails()
  const visible = new Set(["note.md"])

  details.show(1, true, false)
  expect(details.reads(issues, filter).files).toEqual(visible)
  details.headings.set("note.md", "Draft")
  details.show(1, true, false)
  expect(details.reads(issues, filter).files.size).toBe(0)
  details.show(1, true, true)
  expect(details.reads(issues, filter).files).toEqual(visible)
  details.show(1, false, true)
  details.show(1, true, true)
  expect(details.reads(issues, filter).files).toEqual(visible)
  details.show(2, true, true)
  expect(details.reads(issues, filter).files).toEqual(visible)
  expect(artifactHeading("# Ready")).toBe("Ready")
})

it("splits an issue into live agents, ended agents, files, pull requests, and links", () => {
  const live = makeSession({ sessionId: "ses_live", title: "Live", status: "working", activeAt: 2000 })
  const stopped = makeSession({ sessionId: "ses_old", title: "Old", state: "stopped", activeAt: 1500 })

  const linked = issueOf(9, "in_review", {
    sessions: [
      { environmentId: LOCAL, sessionId: "ses_live" },
      { environmentId: LOCAL, sessionId: "ses_old" },
    ],
    artifacts: ["artifacts/spec.md", "https://github.com/shop/web/pull/42", "https://example.com/design"],
  })

  const parts = issueParts(linked, {
    live: new Map([[sessionKey(live.session), live]]),
    past: new Map([[sessionKey(stopped.session), { title: "Old", state: "stopped", harness: "pi", activeAt: 1500 }]]),
    headings: new Map([["spec.md", "Checkout spec"]]),
    pulls: [
      {
        url: "https://github.com/shop/web/pull/42",
        repository: "shop/web",
        number: 42,
        title: "Ship checkout",
        state: "open",
        branch: "feat/checkout",
        additions: 5,
        deletions: 1,
        updatedAt: 3000,
        blockers: [],
        progress: [],
        agent: null,
      },
    ],
  })

  expect(parts.agents.map((a) => a.session.sessionId)).toEqual(["ses_live"])
  expect(parts.ended).toEqual([
    {
      environmentId: LOCAL,
      sessionId: "ses_old",
      title: "Old",
      harness: "pi",
      activeAt: 1500,
      isArchived: false,
    },
  ])
  expect(parts.files).toEqual([{ path: "spec.md", title: "Checkout spec" }])
  expect(parts.pulls.map((p) => [p.number, p.known?.title])).toEqual([[42, "Ship checkout"]])
  expect(parts.links).toEqual(["https://example.com/design"])
})
