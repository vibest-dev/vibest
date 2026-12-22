import { Attention } from "@vibest/schema/attention"
import { Issue } from "@vibest/schema/issue"
import { ProjectFolder, projectNotesPath } from "@vibest/schema/project-folder"
import { LOCAL, MINI, environmentOf, projectOf, type SessionFields, sessionOf } from "@vibest/state/fakes/vibest-mock"
import {
  agentCards,
  focusOf,
  type VibestAttention,
  type VibestIssue,
  type VibestIssueStatus,
  openIssueCount,
} from "@vibest/state/project-focus"
import { activeProjectMember, type ProjectGroup, type ProjectMember } from "@vibest/state/project-groups"
import {
  MODS_OUTDATED,
  REFUSED,
  sessionKey,
  type VibestEnvironment,
  type VibestSession,
  type WatchedState,
} from "@vibest/state/vibest-model"
import { applyLists, emptyState, withInventory } from "@vibest/state/watch-state"
import { describe, expect, it } from "vitest"

import { type IssueLinks, type IssueFilter, IssueDetails, issueResults, artifactHeading } from "./issue-data.ts"
import {
  artifactRelPath,
  focusCardTarget,
  environmentNote,
  projectOfflineEnvironments,
  artifactFile,
  failedBundle,
  loadedBundle,
  mayRead,
  withFeedIssues,
  overviewUnknown,
  type ProjectBundle,
  steadyAgents,
} from "./panel-data.ts"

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

const makeIssue = (number: number, status: VibestIssueStatus, overrides: Partial<VibestIssue> = {}): VibestIssue => ({
  issueId: Issue.ID.make(`iss_${String(number).padStart(12, "0")}IssueIssueIssu`),
  projectId: "prj_1",
  number,
  title: `Issue ${number}`,
  status,
  sessions: [],
  artifacts: [],
  createdAt: number * 100,
  updatedAt: number * 100,
  ...overrides,
})

const links: IssueLinks = { live: new Map(), past: new Map(), headings: new Map() }
const filter: IssueFilter = { query: "", statuses: new Set(), flipped: new Set(), view: "list" }

const group: ProjectGroup = {
  key: "github.com/vibest-dev/vibest",
  label: "vibest",
  members: [
    {
      environmentId: LOCAL,
      label: null,
      machine: null,
      project: projectOf({
        projectId: "prj_local",
        environmentId: LOCAL,
        directory: "/local/vibest",
        repositories: [],
        archivedAt: null,
        changedAt: 0,
      }),
    },
    {
      environmentId: MINI,
      label: "mac-mini",
      machine: "hc-mini",
      project: projectOf({
        projectId: "prj_remote",
        environmentId: MINI,
        directory: "/remote/vibest",
        repositories: [],
        archivedAt: null,
        changedAt: 0,
      }),
    },
  ],
  tops: [],
  sessions: [],
}

describe("panel-data", () => {
  it("picks the active project member by selected session, fallback machine, then first member", () => {
    expect(
      activeProjectMember(group, makeSession({ environmentId: MINI, projectId: "prj_remote" }))?.environmentId,
    ).toBe(MINI)
    expect(activeProjectMember(group, null, MINI)?.environmentId).toBe(MINI)
    expect(activeProjectMember(group, null, "unknown")?.environmentId).toBe(LOCAL)
    expect(activeProjectMember(null, null)).toBeNull()
  })

  it("groups issues by vibest status order, each by number, and counts open ones", () => {
    const issues = [
      makeIssue(1, "done"),
      makeIssue(2, "backlog"),
      makeIssue(3, "in_review"),
      makeIssue(8, "in_progress"),
      makeIssue(5, "blocked"),
      makeIssue(6, "todo"),
      makeIssue(7, "canceled"),
      makeIssue(4, "in_progress"),
    ]

    expect(
      issueResults(issues, links, filter).groups.map(
        (g) => `${g.status}:${g.rows.map((t) => t.issue.number).join(",")}`,
      ),
    ).toEqual(["in_review:3", "blocked:5", "in_progress:4,8", "todo:6", "backlog:2", "done:1", "canceled:7"])
    expect(openIssueCount(issues)).toBe(6)
  })

  it("builds the notes file from the project folder and the shared name", () => {
    const folder = "/home/me/.vibest/projects/prj_1"

    expect(projectNotesPath(folder)).toBe(`${folder}/${ProjectFolder.notes}`)
    expect(projectNotesPath(`${folder}/`)).toBe(`${folder}/${ProjectFolder.notes}`)
  })

  it("extracts relative artifact paths", () => {
    expect(artifactRelPath("artifacts/plan.md")).toBe("plan.md")
    expect(artifactRelPath("./artifacts/reports/summary.md")).toBe("reports/summary.md")
    expect(artifactRelPath("https://github.com/vibest-dev/vibest/pull/1")).toBeNull()
    expect(artifactRelPath("artifacts/")).toBeNull()
    expect(artifactRelPath("README.md")).toBeNull()
  })

  it("shows a chip per link, uses the live state independently of the issue and opens file, PR, then live session", () => {
    const live = makeSession({ title: "Builder" })
    const stopped = makeSession({ environmentId: MINI, title: "Reviewer", state: "stopped", address: null })
    const pr = "https://github.com/vibest-dev/vibest/pull/123/files"

    const row = (artifacts: string[]) =>
      issueResults(
        [makeIssue(1, "in_review", { sessions: [stopped.session, live.session], artifacts })],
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
    expect(result.chips.map((chip) => chip.controlName)).toEqual([
      "Open pull request #123 for I-1",
      "Open artifact docs/report.md for I-1",
      "Session details Reviewer for I-1. This session is stopped. Send it a message with vibest send to resume it.",
      "Open session Builder for I-1",
    ])
    expect(result.chips[2]?.note).toContain("vibest send")
    expect(result.chips[3]?.note).toBeUndefined()
    expect(result.subtitle).toBe("Working")
    expect(result.target).toEqual({ type: "file", rel: "docs/report.md" })
    expect(row([pr]).target).toEqual({ type: "pr", url: pr })
    expect(row([]).target).toEqual({ type: "session", session: live })
  })

  it("scopes duplicate session links to the issue without activity or search state", () => {
    const first = makeSession({ title: "Shop", sessionId: "ses_a", status: "working" })
    const second = makeSession({ title: "Shop", sessionId: "ses_b", status: "idle" })
    const sessions = [first, second]
    const live = new Map(sessions.map((s) => [sessionKey(s.session), s]))
    const issue = makeIssue(42, "todo", { sessions: sessions.map((s) => s.session) })
    const result = issueResults([issue], { ...links, live }, { ...filter, query: "Shop" })

    expect(result.groups[0]?.rows[0]?.chips.map((chip) => chip.controlName)).toEqual([
      "Open session Shop for I-42 (1)",
      "Open session Shop for I-42 (2)",
    ])
  })

  it("counts each matching span in filtered titles and chips and reveals closed results", () => {
    const issues = [
      makeIssue(1, "todo", { title: "Panel" }),
      makeIssue(2, "done", { title: "Panel by panel", artifacts: ["artifacts/Panel.md"] }),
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

  it("lets a search fold its matches without changing the folds used outside search", () => {
    const issues = [makeIssue(1, "done")]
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
    const issues = [makeIssue(1, "todo"), makeIssue(2, "done", { title: "Issue Issue" }), makeIssue(3, "canceled")]
    const search = { ...filter, view, query: "issue", flipped: new Set([view === "board" ? "column-done" : "done"]) }
    const { groups, hits } = issueResults(issues, links, search)

    expect(hits.map((hit) => hit.number)).toEqual([1, 3])
    expect(groups.find((g) => g.status === "done")?.rows).toHaveLength(1)
    expect(groups.find((g) => g.status === "canceled")?.rows[0]?.title.matches[0]?.index).toBe(1)
  })

  describe("mayRead", () => {
    const [local, remote] = group.members

    const inventory = (status: VibestEnvironment["status"]) =>
      withInventory(
        { ...emptyState("Connecting…"), localEnvironmentId: LOCAL, projects: [local!.project, remote!.project] },
        { environmentId: LOCAL, data: [environmentOf(MINI, "mac-mini", status)] },
      )

    const answered = (state: WatchedState, member: ProjectMember, projects = [member.project.project]) =>
      applyLists(state, member.environmentId, { projects, sessions: [], statuses: [], harnesses: [] }, 1)

    it.each([
      ["this Mac", local!, remote!],
      ["the other machine", remote!, local!],
    ])("reads a project on another machine once both have answered, %s first", (_name, first, second) => {
      const once = answered(inventory("connected"), first)
      const both = answered(once, second)

      expect(mayRead(once, once.harnesses, remote!)).toBe(false)
      expect(mayRead(both, both.harnesses, remote!)).toBe(true)
      expect(mayRead(both, both.harnesses, local!)).toBe(true)
    })

    it("asks a machine that cannot be reached, so the panel says it could not load", () => {
      const live = answered(inventory("unreachable"), local!)

      expect(mayRead(live, live.harnesses, remote!)).toBe(true)
    })

    it("reads nothing for a project its machine does not list, or while the watch has a note", () => {
      const live = answered(answered(inventory("connected"), local!), remote!)
      const gone = answered(live, local!, [])

      expect(mayRead(gone, gone.harnesses, local!)).toBe(false)

      for (const note of ["Connecting…", "Not connected to vibest", MODS_OUTDATED, REFUSED])
        expect(mayRead({ ...live, note }, live.harnesses, local!)).toBe(false)
    })
  })

  it("returns only disconnected machines that belong to the selected project group", () => {
    const machines: VibestEnvironment[] = [
      environmentOf(LOCAL, "local", "connected"),
      environmentOf(MINI, "mac-mini", "unreachable", "ssh timed out"),
      environmentOf("work-id", "work.home", "unreachable", "cannot reach 192.168.1.8"),
    ]

    expect(projectOfflineEnvironments(group, machines)).toEqual([
      environmentOf(MINI, "mac-mini", "unreachable", "ssh timed out"),
    ])
    expect(projectOfflineEnvironments(null, machines)).toEqual([])
  })

  it("words a machine that is not connected by its state and why, and gives the login command when it needs one", () => {
    expect(environmentNote(environmentOf(MINI, "mac-mini", "unreachable", "ssh timed out"))).toBe(
      "mac-mini · unreachable · ssh timed out",
    )
    expect(environmentNote(environmentOf("vps-id", "vps", "connecting"))).toBe("vps · connecting")
    expect(environmentNote(environmentOf("vps-id", "vps", "needs_login", "ssh refused the key"))).toBe(
      "vps needs a login: run vibest environment login vps-id",
    )
  })
})

describe("reloading a project's issues", () => {
  const issue: VibestIssue = {
    issueId: Issue.ID.make("iss_000000000001IssueIssueIssu"),
    projectId: "p",
    number: 1,
    title: "t",
    status: "todo" as const,
    sessions: [],
    artifacts: [],
    createdAt: 0,
    updatedAt: 0,
  }

  const item: VibestAttention = {
    environmentId: LOCAL,
    attentionId: Attention.ID.make("att_000000000001AttentionAtten"),
    projectId: "p",
    sessionId: null,
    issueId: null,
    summary: "s",
    ui: null,
    createdAt: 0,
    updatedAt: 0,
    resolvedAt: null,
  }

  const empty: ProjectBundle = {
    memberKey: "local:p",
    directory: "/d",
    environmentId: LOCAL,
    loading: true,
    issues: [],
    loadFailed: false,
    attention: [],
    info: null,
    notes: null,
    loadedAt: 0,
  }

  const [here, elsewhere] = group.members

  it("says nothing about what needs the person until the shown project's issues have loaded", () => {
    expect(overviewUnknown(here!, null)).toBe("Loading…")
    expect(overviewUnknown(here!, empty)).toBe("Loading…")
  })

  it("lets the overview speak once the shown project's issues are loaded", () => {
    const shown = loadedBundle(empty, { issues: [], attention: [], info: null, notes: null }, 5)

    expect(overviewUnknown(here!, shown)).toBe("")
    expect(overviewUnknown(here!, { ...shown, loading: true })).toBe("")
  })

  it("says the issues could not be loaded instead of claiming nothing needs the person", () => {
    const shown = loadedBundle(empty, { issues: [], attention: [], info: null, notes: null }, 5)

    expect(overviewUnknown(here!, failedBundle(empty))).toBe("Couldn't load issues")
    expect(overviewUnknown(here!, failedBundle(shown))).toBe("Couldn't load issues")
  })

  it("waits for a project on another machine like one here", () => {
    expect(overviewUnknown(elsewhere!, null)).toBe("Loading…")
    expect(
      overviewUnknown(elsewhere!, loadedBundle(empty, { issues: [], attention: [], info: null, notes: null }, 5)),
    ).toBe("")
  })

  it("says no project is selected when none is", () => {
    expect(overviewUnknown(null, null)).toBe("No vibest project selected.")
  })

  it("keeps the shown issues, attention and notes when a reload fails", () => {
    const shown = loadedBundle(empty, { issues: [issue], attention: [item], info: null, notes: "# Notes" }, 5)
    const failed = failedBundle({ ...shown, loading: true })

    expect([failed.issues, failed.attention, failed.notes, failed.loadFailed, failed.loading]).toEqual([
      [issue],
      [item],
      "# Notes",
      true,
      false,
    ])
  })
})

it("keeps empty columns and folds them and closed issues until shown", () => {
  const issues = [makeIssue(3, "done"), makeIssue(1, "done"), makeIssue(2, "todo")]
  const { groups } = issueResults(issues, links, { ...filter, view: "board" })
  expect(groups.filter((g) => g.rows.length).map((g) => [g.status, g.rows.map((row) => row.issue.number)])).toEqual([
    ["todo", [2]],
    ["done", [1, 3]],
  ])
  expect(groups.filter((g) => g.folded).map((g) => g.status)).toEqual([
    "in_review",
    "blocked",
    "in_progress",
    "backlog",
    "done",
    "canceled",
  ])

  const shown = issueResults(issues, links, {
    ...filter,
    view: "board",
    flipped: new Set(["column-done", "column-todo"]),
  })

  expect(shown.groups.filter((g) => !g.folded).map((g) => g.status)).toEqual(["done"])
})

describe("focusCardTarget", () => {
  it("opens a live session's terminal, and Issues for a review issue without one", () => {
    const live = makeSession({ sessionId: "w", parentSessionId: "top", status: "blocked" })
    const review = makeIssue(3, "in_review")
    const focus = focusOf(agentCards([{ session: live, depth: 0 }], [review]), [review], [])

    expect(focusCardTarget(focus.needsYou[0]!)).toBe(live)
    expect(focusCardTarget(focus.toReview[0]!)).toBe("issues")
  })
})

describe("a remote project's open panel", () => {
  const remote = group.members[1]!
  const issue = makeIssue(4, "todo", { projectId: remote.project.project.projectId, title: "Old" })

  const bundle: ProjectBundle = {
    memberKey: `${remote.environmentId}:${remote.project.project.projectId}`,
    directory: remote.project.project.directory,
    environmentId: remote.environmentId,
    loading: false,
    issues: [issue],
    loadFailed: false,
    attention: [],
    info: {
      directory: "/remote/vibest/.vibest",
      preferences: "preferences.md",
      notes: "notes.md",
      memory: "memory",
      artifacts: "/remote/vibest/.vibest/artifacts",
    },
    notes: null,
    loadedAt: 5,
  }

  it("takes an issue update for a project on another machine", () => {
    const next = withFeedIssues(bundle, remote.project.project.projectId, [
      { ...issue, environmentId: remote.environmentId, title: "New", updatedAt: issue.updatedAt + 1 },
    ])

    expect(next?.issues.map((item) => item.title)).toEqual(["New"])
    expect(
      withFeedIssues(bundle, issue.projectId, [
        { ...issue, environmentId: LOCAL, title: "Not this owner", updatedAt: 2_000 },
      ])?.issues,
    ).toEqual([issue])
    expect(
      withFeedIssues(bundle, "other", [
        { ...issue, environmentId: remote.environmentId, title: "New", updatedAt: issue.updatedAt + 1 },
      ])?.issues,
    ).toEqual([issue])
  })

  it("limits reads to changed issues and the past session that changed, including while Issues was closed", () => {
    const stopped = makeSession({ environmentId: MINI, title: "Reviewer", state: "stopped", address: null }).session
    const key = sessionKey(stopped)
    const other = makeSession({ environmentId: MINI, sessionId: "ses_2", state: "stopped", address: null }).session
    const linked = { ...issue, sessions: [stopped], artifacts: ["artifacts/note.md"] }
    const second = makeIssue(5, "todo", { sessions: [other], artifacts: ["artifacts/other.md"] })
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
      makeIssue(5, "done", { artifacts: ["artifacts/closed.md"] }),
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

  it("opens an artifact on its machine with the project name in its breadcrumb", () => {
    expect(artifactFile(bundle.info!, "note.md", remote.machine, group.label)).toEqual({
      path: "/remote/vibest/.vibest/artifacts/note.md",
      on: "hc-mini",
      project: { directory: bundle.info!.directory, label: "vibest" },
    })
    expect(artifactFile(bundle.info!, "note.md", null, group.label).on).toBeNull()
  })
})

describe("steadyAgents", () => {
  const agent = (sessionId: string, createdAt: number, over: SessionFields = {}) => ({
    session: makeSession({ sessionId, createdAt, parentSessionId: "ses_1", status: "done", ...over }),
    depth: 0,
  })

  const ids = (rows: ReturnType<typeof agent>[]) => steadyAgents(rows, []).map((c) => c.session.session.sessionId)

  it("keeps every agent in its place, newest first, when one starts working or was active last", () => {
    const quiet = [agent("a", 1), agent("b", 2), agent("c", 3)]
    const busy = [agent("a", 1, { status: "working", activeAt: 9000 }), agent("b", 2), agent("c", 3)]

    expect(ids(quiet)).toEqual(["c", "b", "a"])
    expect(ids(busy)).toEqual(["c", "b", "a"])
  })
})
