import { Issue } from "@vibest/schema/issue"
import { ProjectFolder, projectNotesPath } from "@vibest/schema/project-folder"
import { describe, expect, it } from "vitest"

import { LOCAL, MINI, environmentOf, issueOf, projectOf, type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import { revealIssue } from "../src/issues.ts"
import {
  agentRows,
  artifactFile,
  artifactRelPath,
  environmentNote,
  failedBundle,
  focusCardTarget,
  loadedBundle,
  mayRead,
  overviewUnknown,
  type ProjectBundle,
  projectOfflineEnvironments,
  steadyAgents,
  withFeedIssues,
} from "../src/panel-data.ts"
import { projectPanel } from "../src/panel-state.ts"
import { agentCards, focusOf, type VibestIssue, workingAmong } from "../src/project-focus.ts"
import { activeProjectMember, type ProjectGroup, type ProjectMember } from "../src/project-groups.ts"
import {
  LAYOUT_TOO_OLD,
  sessionKey,
  REFUSED,
  type VibestEnvironment,
  type VibestSession,
  type WatchedState,
} from "../src/vibest-model.ts"
import { applyLists, emptyState, withInventory } from "../src/watch-state.ts"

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

const group: ProjectGroup = {
  key: "github.com/vibest-dev/vibest",
  label: "vibest",
  name: "vibest",
  machine: null,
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

      for (const note of ["Connecting…", "Not connected to vibest", LAYOUT_TOO_OLD, REFUSED])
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
    const login = environmentOf("vps-id", "vps", "needs_login", "ssh refused the key")

    expect(environmentNote([], environmentOf(MINI, "mac-mini", "unreachable", "ssh timed out"))).toBe(
      "mac-mini · unreachable · ssh timed out",
    )
    expect(environmentNote([], environmentOf("vps-id", "vps", "connecting"))).toBe("vps · connecting")
    expect(environmentNote([login], login)).toBe("vps needs a login: run vibest environment login vps")
    expect(environmentNote([login, environmentOf("other-id", "vps", "connected")], login)).toBe(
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

  const empty: ProjectBundle = {
    memberKey: "local:p",
    directory: "/d",
    environmentId: LOCAL,
    loading: true,
    issues: [],
    loadFailed: false,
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
    const shown = loadedBundle(empty, { issues: [], info: null, notes: null }, 5)

    expect(overviewUnknown(here!, shown)).toBe("")
    expect(overviewUnknown(here!, { ...shown, loading: true })).toBe("")
  })

  it("lets the overview show what is known when the issues could not be loaded", () => {
    const shown = loadedBundle(empty, { issues: [], info: null, notes: null }, 5)

    expect(overviewUnknown(here!, failedBundle(empty))).toBe("")
    expect(overviewUnknown(here!, failedBundle(shown))).toBe("")
  })

  it("waits for a project on another machine like one here", () => {
    expect(overviewUnknown(elsewhere!, null)).toBe("Loading…")
    expect(overviewUnknown(elsewhere!, loadedBundle(empty, { issues: [], info: null, notes: null }, 5))).toBe("")
  })

  it("says no project is selected when none is", () => {
    expect(overviewUnknown(null, null)).toBe("No vibest project selected.")
  })

  it("keeps the shown issues and notes when a reload fails", () => {
    const shown = loadedBundle(empty, { issues: [issue], info: null, notes: "# Notes" }, 5)
    const failed = failedBundle({ ...shown, loading: true })

    expect([failed.issues, failed.notes, failed.loadFailed, failed.loading]).toEqual([[issue], "# Notes", true, false])
  })
})

describe("focusCardTarget", () => {
  it("opens a live session's terminal, and Issues for a review issue without one", () => {
    const live = makeSession({ sessionId: "w", parentSessionId: "top", status: "blocked" })
    const review = issueOf(3, "in_review")
    const focus = focusOf(agentCards([{ session: live, depth: 0 }], [review]), [review], [])

    expect(focusCardTarget(focus.needsYou[0]!)).toBe(live)
    expect(focusCardTarget(focus.toReview[0]!)).toBe("issues")
  })
})

describe("a remote project's open panel", () => {
  const remote = group.members[1]!
  const issue = issueOf(4, "todo", { projectId: remote.project.project.projectId, title: "Old" })

  const bundle: ProjectBundle = {
    memberKey: `${remote.environmentId}:${remote.project.project.projectId}`,
    directory: remote.project.project.directory,
    environmentId: remote.environmentId,
    loading: false,
    issues: [issue],
    loadFailed: false,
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

  it("opens an artifact on its machine with the project name in its breadcrumb", () => {
    expect(artifactFile(bundle.info!, "note.md", remote.machine!, group.label)).toEqual({
      path: "/remote/vibest/.vibest/artifacts/note.md",
      on: "hc-mini",
      project: { directory: bundle.info!.directory, label: "vibest" },
    })
    expect(artifactFile(bundle.info!, "note.md", null, group.label).on).toBeNull()
  })
})

it("reveals a linked issue in either view without unfolding unrelated groups", () => {
  const panel = { ...projectPanel({}, "app"), flipped: ["column-todo", "blocked"] }

  expect(revealIssue(panel, "todo")).toEqual(["blocked"])
  expect(revealIssue({ ...panel, issuesView: "list" }, "done")).toEqual(["column-todo", "blocked", "done"])
})

describe("steadyAgents", () => {
  const agent = (sessionId: string, createdAt: number, over: SessionFields = {}) => ({
    session: makeSession({ sessionId, createdAt, parentSessionId: "ses_1", status: "done", ...over }),
    depth: 0,
  })

  const ids = (rows: ReturnType<typeof agent>[]) => steadyAgents(rows, []).map((c) => c.session.session.sessionId)

  it("puts waiting branches before pins and counts helpers hidden by nested folds", () => {
    const remote = agent("sibling", 4, { environmentId: MINI, parentSessionId: null, parent: "starter" })

    const rows = [
      agent("new", 6),
      agent("pinned", 5, { address: "pin" }),
      agent("starter", 1, { title: "Starter on this machine" }),
      agent("child", 3, { parentSessionId: "starter" }),
      agent("question", 2, { parentSessionId: "child", status: "blocked" }),
      { session: { ...remote.session, parentEnvironmentId: LOCAL }, depth: 0 },
      agent("other", 7, { parentSessionId: "elsewhere" }),
    ]

    const show = (...folds: string[]) =>
      agentRows(makeSession(), steadyAgents(rows, []), new Set(["pin"]), new Set(folds))

    const key = (sessionId: string) => sessionKey({ environmentId: LOCAL, sessionId })

    expect(show().map(({ session, depth }) => [session.session.sessionId, depth])).toEqual([
      ["starter", 0],
      ["child", 1],
      ["question", 2],
      ["sibling", 1],
      ["pinned", 0],
      ["new", 0],
    ])
    expect(show()[3]?.startedBy).toBe("Starter on this machine")
    const folded = show(key("starter"), key("child"))

    expect(folded).toHaveLength(3)
    expect(folded[0]).toMatchObject({ folded: true, under: 3, waiting: 1 })
    expect(folded[1]).toMatchObject({ pinned: true })
  })

  it("keeps every agent in its place, newest first, when one starts working or was active last", () => {
    const quiet = [agent("a", 1), agent("b", 2), agent("c", 3)]
    const busy = [agent("a", 1, { status: "working", activeAt: 9000 }), agent("b", 2), agent("c", 3)]

    expect(ids(quiet)).toEqual(["c", "b", "a"])
    expect(ids(busy)).toEqual(["c", "b", "a"])
  })
})

describe("the working count of the overview", () => {
  it("counts only agents that the Agents page lists", () => {
    const main = { session: makeSession({ sessionId: "ses_main" }), depth: 0 }
    const helper = { session: makeSession({ sessionId: "ses_helper" }), depth: 0 }
    const focus = focusOf(agentCards([main, helper], []), [], [])

    expect(workingAmong(focus, [helper])).toBe(1)
    expect(workingAmong(focus, [])).toBe(0)
  })
})
