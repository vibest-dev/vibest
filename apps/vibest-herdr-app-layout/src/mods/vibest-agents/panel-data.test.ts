import { Attention } from "@vibest/schema/attention"
import { Issue } from "@vibest/schema/issue"
import { ProjectFolder, projectNotesPath } from "@vibest/schema/project-folder"
import { describe, expect, it } from "vitest"

import { resolveSelection } from "../../shared/focus-target.ts"
import type { ProjectGroup } from "../../shared/project-groups.ts"
import { projectStatus } from "../../shared/project-status.ts"
import { LOCAL, MINI, environmentOf, projectOf, type SessionFields, sessionOf } from "../../shared/vibest-mock.ts"
import { MODS_OUTDATED, REFUSED, type VibestEnvironment, type VibestSession } from "../../shared/vibest-model.ts"
import type { VibestAttention, VibestIssue, VibestIssueStatus } from "../../shared/vibest-source.ts"
import { emptyState } from "../../shared/watch-state.ts"
import {
  activeProjectMember,
  agentCards,
  artifactRelPath,
  focusOf,
  groupIssues,
  issueBoard,
  environmentNote,
  openIssueCount,
  projectOfflineEnvironments,
  sessionChipInfo,
  artifactFile,
  failedBundle,
  loadedBundle,
  mayRead,
  withFeedIssues,
  overviewUnknown,
  type ProjectBundle,
  projectRows,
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
  it("keeps the inspector on the selected stopped owner over another owner's focused terminal", () => {
    const local = makeSession({ projectId: "prj_local" })
    const remote = makeSession({ projectId: "prj_remote", environmentId: MINI, address: null })
    const merged = { ...group, sessions: [local, remote], tops: [local] }
    const stopped = { projectKey: group.key, environmentId: MINI, sessionId: remote.session.sessionId }
    const selected = resolveSelection([merged], stopped, new Set(["t1"]))

    expect(activeProjectMember(selected?.group, selected?.top ?? null, LOCAL)?.environmentId).toBe(MINI)
    expect(resolveSelection([merged], stopped, new Set())?.top).toBe(remote)
  })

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

    expect(groupIssues(issues).map((g) => `${g.status}:${g.issues.map((t) => t.number).join(",")}`)).toEqual([
      "backlog:2",
      "todo:6",
      "in_progress:4,8",
      "in_review:3",
      "blocked:5",
      "done:1",
      "canceled:7",
    ])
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

  it("resolves session chips from group sessions with short id fallback", () => {
    const s = makeSession({ sessionId: "ses_abc123456789", title: "Builder" })

    expect(sessionChipInfo(s.session, [s])).toEqual({ session: s, label: "Builder" })
    expect(sessionChipInfo({ environmentId: LOCAL, sessionId: "ses_missing99999" }, [s])).toEqual({
      session: null,
      label: "ses_missing99999",
    })
  })

  it("reads a project, on this machine or another, only from a live watch that lists it there", () => {
    const [local, remote] = group.members
    const now = 1_000_000
    const lease = { owner: "a", at: now }
    const live = { ...emptyState(""), projects: [local!.project, remote!.project] }

    expect(mayRead(live, lease, local!, now - 1, now)).toBe(true)
    expect(mayRead(live, lease, remote!, now - 1, now)).toBe(true)
    expect(mayRead({ ...live, projects: [remote!.project] }, lease, local!, now - 1, now)).toBe(false)
    expect(mayRead({ ...live, projects: [local!.project] }, lease, remote!, now - 1, now)).toBe(false)
  })

  it("reads nothing from a state the watch has not delivered: connecting, disconnected, or left by an earlier run", () => {
    const [local] = group.members
    const now = 1_000_000
    const lease = { owner: "a", at: now }
    const cached = { ...emptyState(""), projects: [local!.project] }

    expect(mayRead({ ...cached, note: "Connecting…" }, lease, local!, now - 1, now)).toBe(false)
    expect(mayRead({ ...cached, note: "Not connected to vibest" }, lease, local!, now - 1, now)).toBe(false)
    expect(mayRead({ ...cached, note: MODS_OUTDATED }, lease, local!, now - 1, now)).toBe(false)
    expect(mayRead({ ...cached, note: REFUSED }, lease, local!, now - 1, now)).toBe(false)
    expect(mayRead(cached, null, local!, now - 1, now)).toBe(false)
    expect(mayRead(cached, { owner: "a", at: now - 10 * 60_000 }, local!, now - 1, now)).toBe(false)
    expect(mayRead(cached, { owner: "a", at: now - 5_000 }, local!, now - 1_000, now)).toBe(false)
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
    failure: null,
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

    expect(overviewUnknown(here!, failedBundle(empty, "load"))).toBe("Couldn't load issues")
    expect(overviewUnknown(here!, failedBundle(shown, "load"))).toBe("Couldn't load issues")
  })

  it("keeps the overview when only a reply or a Dismiss failed", () => {
    const shown = loadedBundle(empty, { issues: [], attention: [item], info: null, notes: null }, 5)

    expect(overviewUnknown(here!, failedBundle(shown, "reply"))).toBe("")
    expect(overviewUnknown(here!, failedBundle(shown, "dismiss"))).toBe("")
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

  it("keeps the shown attention when a reply fails, and says why", () => {
    const shown = loadedBundle(empty, { issues: [], attention: [item], info: null, notes: null }, 5)
    const failed = failedBundle(shown, "reply")

    expect([failed.attention, failed.failure]).toEqual([[item], "reply"])
  })

  it("keeps the shown issues, attention and notes when a reload or a Dismiss fails, and says why", () => {
    const shown = loadedBundle(empty, { issues: [issue], attention: [item], info: null, notes: "# Notes" }, 5)
    const failed = failedBundle({ ...shown, loading: true }, "load")

    expect([failed.issues, failed.attention, failed.notes, failed.failure, failed.loading]).toEqual([
      [issue],
      [item],
      "# Notes",
      "load",
      false,
    ])
  })
})

describe("agentCards", () => {
  const issue = (number: number, sessions: readonly string[]): VibestIssue => ({
    issueId: Issue.ID.make(`iss_${String(number).padStart(12, "0")}IssueIssueIssu`),
    projectId: "prj_1",
    number,
    title: `Issue ${number}`,
    status: "in_progress",
    sessions: sessions.map((sessionId) => ({ sessionId, environmentId: LOCAL })),
    artifacts: [],
    createdAt: 1,
    updatedAt: 1,
  })

  it("puts the agents that need the person first, then those working, and sets the finished ones apart", () => {
    const rows = [
      {
        session: makeSession({
          sessionId: "a",
          title: "Helper A",
          agent: "helper",
          parentSessionId: "top",
          status: "idle",
          activeAt: 5,
        }),
        depth: 0,
      },
      {
        session: makeSession({
          sessionId: "b",
          title: "Helper B",
          parentSessionId: "top",
          status: "working",
          activeAt: 9,
        }),
        depth: 0,
      },
      {
        session: makeSession({ sessionId: "c", title: "Reviewer", parentSessionId: "b", status: "idle", activeAt: 7 }),
        depth: 1,
      },
      {
        session: makeSession({
          sessionId: "d",
          title: "Helper D",
          parentSessionId: "top",
          status: "blocked",
          activeAt: 1,
        }),
        depth: 0,
      },
    ]

    const attention: VibestAttention[] = [
      {
        environmentId: LOCAL,
        attentionId: Attention.ID.make("att_000000000001AttentionAtten"),
        projectId: "prj_1",
        sessionId: "c",
        issueId: null,
        summary: "Which branch?",
        ui: null,
        createdAt: 1,
        updatedAt: 1,
        resolvedAt: null,
      },
      {
        environmentId: LOCAL,
        attentionId: Attention.ID.make("att_000000000002AttentionAtten"),
        projectId: "prj_1",
        sessionId: "a",
        issueId: null,
        summary: "Answered already",
        ui: null,
        createdAt: 1,
        updatedAt: 1,
        resolvedAt: 2,
      },
    ]

    const cards = agentCards(rows, [issue(2, ["a"]), issue(1, ["b"]), issue(3, ["a"])], attention)

    expect(cards.active.map((card) => card.session.session.sessionId)).toEqual(["c", "d", "b"])
    expect(cards.finished.map((card) => card.session.session.sessionId)).toEqual(["a"])
    expect(cards.active[0]).toMatchObject({ startedBy: "Helper B", issues: [], role: "coordinator" })
    expect(cards.active[0]?.asks.map((ask) => ask.summary)).toEqual(["Which branch?"])
    expect(cards.active[2]?.issues.map((each) => each.number)).toEqual([1])
    expect(cards.finished[0]).toMatchObject({ startedBy: null, asks: [], role: "helper" })
    expect(cards.finished[0]?.issues.map((each) => each.number)).toEqual([2, 3])
  })
})

describe("issueBoard", () => {
  it("gives a column to each status that has issues, and names the statuses that have none", () => {
    const issue = (number: number, status: VibestIssueStatus): VibestIssue => ({
      issueId: Issue.ID.make(`iss_${String(number).padStart(12, "0")}IssueIssueIssu`),
      projectId: "prj_1",
      number,
      title: `Issue ${number}`,
      status,
      sessions: [],
      artifacts: [],
      createdAt: 1,
      updatedAt: 1,
    })

    const board = issueBoard([issue(3, "done"), issue(1, "done"), issue(2, "todo")])

    expect(board.columns.map((column) => [column.status, column.issues.map((each) => each.number)])).toEqual([
      ["todo", [2]],
      ["done", [1, 3]],
    ])
    expect(board.empty).toEqual(["backlog", "in_progress", "in_review", "blocked", "canceled"])
  })
})

describe("focusOf", () => {
  const issue = (number: number, status: VibestIssueStatus, sessions: readonly string[]): VibestIssue => ({
    issueId: Issue.ID.make(`iss_${String(number).padStart(12, "0")}IssueIssueIssu`),
    projectId: "prj_1",
    number,
    title: `Issue ${number}`,
    status,
    sessions: sessions.map((sessionId) => ({ sessionId, environmentId: LOCAL })),
    artifacts: [],
    createdAt: 1,
    updatedAt: 1,
  })

  const row = (id: string, name: string, status: VibestSession["status"]) => ({
    session: makeSession({ sessionId: id, title: name, parentSessionId: "top", status }),
    depth: 0,
  })

  it("says first what waits for the person, then what is ready to review, then what is working", () => {
    const issues = [issue(1, "in_progress", ["w"]), issue(2, "in_review", ["d"]), issue(3, "done", ["i"])]

    const attention: VibestAttention[] = [
      {
        environmentId: LOCAL,
        attentionId: Attention.ID.make("att_000000000001AttentionAtten"),
        projectId: "prj_1",
        sessionId: "w",
        issueId: null,
        summary: "Which branch?",
        ui: null,
        createdAt: 1,
        updatedAt: 1,
        resolvedAt: null,
      },
    ]

    const rows = [row("w", "Asker", "working"), row("b", "Stuck", "blocked"), row("d", "Finisher", "idle")]

    const focus = focusOf(
      agentCards([...rows, row("i", "Old", "idle"), row("r", "Runner", "working")], issues, attention),
      issues,
      attention,
    )

    expect(focus.needsYou.map((item) => [item.title, item.detail])).toEqual([
      ["Which branch?", "Asker"],
      ["Stuck is waiting for you", ""],
    ])
    expect(focus.toReview.map((item) => [item.title, item.detail, item.session?.session.sessionId])).toEqual([
      ["I-2 Issue 2", "In review", "d"],
    ])
    expect(focus.working.map((item) => item.title)).toEqual(["Runner"])
    expect(focus.headline).toBe("2 waiting for you")
  })

  it("agrees with the project status the sidebar row shows", () => {
    const root = (status: VibestSession["status"]) =>
      makeSession({ sessionId: "root", title: "Root", parentSessionId: null, status })

    const sub = (status: VibestSession["status"]) =>
      makeSession({ sessionId: "sub", title: "Sub", parentSessionId: "root", status })

    const open: VibestAttention = {
      environmentId: LOCAL,
      attentionId: Attention.ID.make("att_000000000001AttentionAtten"),
      projectId: "prj_1",
      sessionId: null,
      issueId: null,
      summary: "Pick one",
      ui: null,
      createdAt: 1,
      updatedAt: 1,
      resolvedAt: null,
    }

    const overview = (sessions: VibestSession[], attention: VibestAttention[]) =>
      focusOf(agentCards(projectRows({ ...group, sessions }), [], attention), [], attention)

    const waiting = [root("blocked"), sub("idle")]
    const asked = [root("done"), sub("done")]
    const working = [root("done"), sub("working")]

    expect(projectStatus(waiting, 0)).toBe("blocked")
    expect(overview(waiting, []).needsYou.map((item) => item.title)).toEqual(["Root is waiting for you"])
    expect(projectStatus(asked, 1)).toBe("blocked")
    expect(overview(asked, [open]).needsYou.map((item) => item.title)).toEqual(["Pick one"])
    expect(projectStatus(working, 0)).toBe("working")
    expect(overview(working, []).headline).toBe("Nothing needs you. 1 working")

    for (const sessions of [waiting, asked, working, [root("error")], [sub("working")], [root("idle")]]) {
      expect(overview(sessions, []).status).toBe(projectStatus(sessions, 0))
      expect(overview(sessions, [open]).status).toBe(projectStatus(sessions, 1))
    }
  })

  it("says so when nothing needs the person", () => {
    const quiet = focusOf(agentCards([row("r", "Runner", "working"), row("i", "Old", "idle")], [], []), [], [])

    expect(quiet.headline).toBe("Nothing needs you. 1 working")
    expect(focusOf(agentCards([row("i", "Old", "idle")], [], []), [], []).headline).toBe("Nothing needs you")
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
    failure: null,
    attention: [],
    info: {
      directory: remote.project.project.directory,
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

  it("opens an artifact on the machine the project is on", () => {
    expect(artifactFile(bundle.info!.artifacts, "note.md", remote.machine)).toEqual({
      path: "/remote/vibest/.vibest/artifacts/note.md",
      on: "hc-mini",
    })
    expect(artifactFile("/local/artifacts", "note.md", null).on).toBeNull()
  })
})
