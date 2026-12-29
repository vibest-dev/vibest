import { expect, it } from "vitest"

import { issueOf, LOCAL, MINI, type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import {
  artifactHeading,
  IssueDetails,
  type IssueFilter,
  type IssueLinks,
  issueParts,
  issueResults,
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

it("groups issues by vibest status order, each by number, and counts open ones", () => {
  const issues = [
    issueOf(1, "done"),
    issueOf(2, "backlog"),
    issueOf(3, "in_review"),
    issueOf(8, "in_progress"),
    issueOf(5, "blocked"),
    issueOf(6, "todo"),
    issueOf(7, "canceled"),
    issueOf(4, "in_progress"),
  ]

  expect(
    issueResults(issues, links, filter).groups.map(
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

it("unfolds a closed group in the list when clicked", () => {
  const issues = [issueOf(1, "done"), issueOf(2, "todo")]
  const { groups } = issueResults(issues, links, { ...filter, flipped: new Set(["done"]) })

  expect(groups.map((g) => [g.status, g.folded, g.rows.map((row) => row.issue.number)])).toEqual([
    ["todo", false, [2]],
    ["done", false, [1]],
  ])
})

it("shows a non-PR URL artifact as a link chip without making it the row target", () => {
  const url = "https://example.com/notes"
  const row = issueResults([issueOf(1, "in_review", { artifacts: [url] })], links, filter).groups[0]!.rows[0]!

  expect(row.chips).toEqual([
    {
      name: `Open link ${url}`,
      label: { value: url, matches: [] },
      target: { type: "url", url },
    },
  ])
  expect(row.target).toBeUndefined()
})

it("says Not started on an unstarted todo and names the past state when sessions are over", () => {
  const stopped = makeSession({ sessionId: "ses_stopped", title: "Reviewer", state: "stopped", address: null }).session

  const archived = makeSession({
    sessionId: "ses_archived",
    title: "Planner",
    state: "archived",
    address: null,
  }).session

  const pastLinks: IssueLinks = {
    live: new Map(),
    past: new Map([
      [sessionKey(stopped), stopped],
      [sessionKey(archived), archived],
    ]),
    headings: new Map(),
  }

  const rowOf = (item: ReturnType<typeof issueOf>) => issueResults([item], pastLinks, filter).groups[0]!.rows[0]!
  const stoppedRow = rowOf(issueOf(3, "in_review", { sessions: [stopped] }))
  const archivedRow = rowOf(issueOf(4, "in_review", { sessions: [archived] }))

  expect(rowOf(issueOf(1, "todo")).subtitle).toBe("Not started")
  expect(rowOf(issueOf(2, "backlog")).subtitle).toBe("")
  expect(stoppedRow.subtitle).toBe("Stopped")
  expect(stoppedRow.target).toBeUndefined()
  expect(archivedRow.subtitle).toBe("Archived")
  expect(archivedRow.target).toBeUndefined()
})

it("shows a chip per link, uses the live state independently of the issue and opens file, PR, then live session", () => {
  const live = makeSession({ title: "Builder" })
  const stopped = makeSession({ environmentId: MINI, title: "Reviewer", state: "stopped", address: null })
  const pr = "https://github.com/vibest-dev/vibest/pull/123/files"

  const row = (artifacts: string[]) =>
    issueResults(
      [issueOf(1, "in_review", { sessions: [stopped.session, live.session], artifacts })],
      {
        live: new Map([[sessionKey(live.session), live]]),
        past: new Map([[sessionKey(stopped.session), stopped.session]]),
        headings: new Map([["docs/report.md", artifactHeading("---\nname: draft\n---\n## Panel notes\n# Appendix")]]),
      },
      filter,
    ).groups[0]!.rows[0]!

  const result = row([pr, "artifacts/docs/report.md"])
  expect(result.chips.map((chip) => chip.label.value)).toEqual([
    "#123",
    "Panel notes",
    "Stopped · Reviewer",
    "Working · Builder",
  ])
  expect(result.chips.map((chip) => chip.name)).toEqual([
    "Open pull request #123",
    "Open artifact docs/report.md",
    "Session details Reviewer",
    "Open session Builder",
  ])
  expect(result.chips[2]?.note).toContain("vibest send")
  expect(result.chips[3]?.note).toBeUndefined()
  expect(result.subtitle).toBe("Working")
  expect(result.target).toEqual({ type: "file", rel: "docs/report.md" })
  expect(row([pr]).target).toEqual({ type: "pr", url: pr })
  expect(row([]).target).toEqual({ type: "session", session: live })
})

it("counts each matching span in filtered titles and chips and reveals closed results", () => {
  const issues = [
    issueOf(1, "todo", { title: "Panel" }),
    issueOf(2, "done", { title: "Panel by panel", artifacts: ["artifacts/Panel.md"] }),
  ]

  const results = issueResults(issues, links, { ...filter, query: "panel", statuses: new Set(["done"]) })
  expect(results.hits.map((hit) => hit.number)).toEqual([2, 2, 2])
  expect(results.groups[0]?.folded).toBe(false)
  expect(results.groups[0]?.rows[0]?.title.matches).toEqual([
    { start: 0, end: 5, index: 0 },
    { start: 9, end: 14, index: 1 },
  ])
  expect(results.groups[0]?.rows[0]?.chips[0]?.label.matches).toEqual([{ start: 0, end: 5, index: 2 }])
  expect(issueResults(issues, links, filter).groups.map((g) => g.folded)).toEqual([false, true])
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

it.each(["list", "board"] as const)("numbers only visible matches in %s search", (view) => {
  const issues = [issueOf(1, "todo"), issueOf(2, "done", { title: "Issue Issue" }), issueOf(3, "canceled")]
  const search = { ...filter, view, query: "issue", flipped: new Set([view === "board" ? "column-done" : "done"]) }
  const { groups, hits } = issueResults(issues, links, search)

  expect(hits.map((hit) => hit.number)).toEqual([1, 3])
  expect(groups.find((g) => g.status === "done")?.rows).toHaveLength(1)
  expect(groups.find((g) => g.status === "canceled")?.rows[0]?.title.matches[0]?.index).toBe(1)
})

it("keeps empty columns and folds them and closed issues until shown", () => {
  const issues = [issueOf(3, "done"), issueOf(1, "done"), issueOf(2, "todo")]
  const { groups } = issueResults(issues, links, { ...filter, view: "board" })
  expect(groups.filter((g) => g.rows.length).map((g) => [g.status, g.rows.map((row) => row.issue.number)])).toEqual([
    ["todo", [2]],
  ])
  expect(groups.filter((g) => g.folded).map((g) => [g.status, g.count])).toEqual([
    ["in_review", 0],
    ["blocked", 0],
    ["in_progress", 0],
    ["backlog", 0],
    ["done", 2],
    ["canceled", 0],
  ])

  const shown = issueResults(issues, links, {
    ...filter,
    view: "board",
    flipped: new Set(["column-done", "column-todo"]),
  })

  expect(shown.groups.filter((g) => !g.folded).map((g) => [g.status, g.rows.map((row) => row.issue.number)])).toEqual([
    ["done", [1, 3]],
  ])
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
  const row = issueResults([updated], details, filter).groups[0]!.rows[0]!
  expect(row.chips.map((chip) => chip.label.value)).toEqual(["Ready", "Archived · Reviewer"])
  expect(row.chips[1]?.note).toBe("This session is archived.")
})

it("refreshes visible headings and their search hits on reselect or focus, not redraw", () => {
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
  details.headings.set("note.md", artifactHeading("# Ready"))
  expect(issueResults(issues, details, { ...filter, query: "Draft" }).hits).toEqual([])
  expect(issueResults(issues, details, { ...filter, query: "Ready" }).hits).toEqual([issues[0]])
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
      isListed: false,
    },
  ])
  expect(parts.files).toEqual([{ path: "spec.md", title: "Checkout spec" }])
  expect(parts.pulls.map((p) => [p.number, p.known?.title])).toEqual([[42, "Ship checkout"]])
  expect(parts.links).toEqual(["https://example.com/design"])
})
