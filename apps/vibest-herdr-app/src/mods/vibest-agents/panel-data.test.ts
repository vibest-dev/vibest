import { describe, expect, it } from "vitest"

import type { ProjectGroup } from "../../shared/project-groups.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import type { VibestAttention, VibestIssue, VibestIssueStatus } from "../../shared/vibest-source.ts"
import { emptyState } from "../../shared/watch-state.ts"
import {
  activeProjectMember,
  artifactRelPath,
  groupIssues,
  openIssueCount,
  projectOfflineMachines,
  sessionChipInfo,
  failedBundle,
  isListed,
  loadedBundle,
  type ProjectBundle,
} from "./panel-data.ts"

const makeSession = (overrides: Partial<VibestSession> = {}): VibestSession => ({
  id: "ses_1",
  projectId: "prj_1",
  machine: "local",
  parentId: null,
  name: "Coordinator",
  agent: "coordinator",
  harness: "pi",
  status: "working",
  branch: "main",
  terminal: "t1",
  lastActive: 1000,
  finished: null,
  to: [],
  ...overrides,
})

const makeIssue = (number: number, status: VibestIssueStatus, overrides: Partial<VibestIssue> = {}): VibestIssue => ({
  id: `tsk_${number}`,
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
      machine: "local",
      project: {
        id: "prj_local",
        machine: "local",
        directory: "/local/vibest",
        activity: "idle",
        repositories: [],
        changedAt: 0,
      },
    },
    {
      machine: "mac-mini",
      project: {
        id: "prj_remote",
        machine: "mac-mini",
        directory: "/remote/vibest",
        activity: "working",
        repositories: [],
        changedAt: 0,
      },
    },
  ],
  tops: [],
  sessions: [],
  activity: "working",
}

describe("panel-data", () => {
  it("picks the active project member by selected session, fallback machine, then first member", () => {
    expect(activeProjectMember(group, makeSession({ machine: "mac-mini" }))?.machine).toBe("mac-mini")
    expect(activeProjectMember(group, null, "mac-mini")?.machine).toBe("mac-mini")
    expect(activeProjectMember(group, null, "unknown")?.machine).toBe("local")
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

  it("extracts relative artifact paths", () => {
    expect(artifactRelPath("artifacts/plan.md")).toBe("plan.md")
    expect(artifactRelPath("./artifacts/reports/summary.md")).toBe("reports/summary.md")
    expect(artifactRelPath("https://github.com/vibest-dev/vibest/pull/1")).toBeNull()
    expect(artifactRelPath("artifacts/")).toBeNull()
    expect(artifactRelPath("README.md")).toBeNull()
  })

  it("resolves session chips from group sessions with short id fallback", () => {
    const s = makeSession({ id: "ses_abc123456789", name: "Builder" })

    expect(sessionChipInfo("ses_abc123456789", [s])).toEqual({ session: s, label: "Builder" })
    expect(sessionChipInfo("ses_missing99999", [s])).toEqual({ session: null, label: "ses_missin" })
  })

  it("treats a project that left the feed, as an archive does, as no longer listed", () => {
    const [local, remote] = group.members
    const state = { ...emptyState(""), projects: [local!.project] }

    expect([isListed(state, local!), isListed(state, remote!), isListed({ ...state, projects: [] }, local!)]).toEqual([
      true,
      false,
      false,
    ])
  })

  it("returns only disconnected machines that belong to the selected project group", () => {
    const machines = [
      { name: "local", state: "connected", reason: "" },
      { name: "mac-mini", state: "unreachable", reason: "ssh timed out" },
      { name: "work.home", state: "unreachable", reason: "cannot reach 192.168.1.8" },
    ]

    expect(projectOfflineMachines(group, machines)).toEqual([
      { name: "mac-mini", state: "unreachable", reason: "ssh timed out" },
    ])
    expect(projectOfflineMachines(null, machines)).toEqual([])
  })
})

describe("reloading a project's issues", () => {
  const issue: VibestIssue = {
    id: "i1",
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
    id: "a1",
    projectId: "p",
    sessionId: null,
    issueId: null,
    summary: "s",
    createdAt: 0,
    updatedAt: 0,
    resolvedAt: null,
  }

  const empty: ProjectBundle = {
    memberKey: "local:p",
    directory: "/d",
    machine: "local",
    loading: true,
    issues: [],
    issuesNote: "",
    attention: [],
    info: null,
    notes: null,
    loadedAt: 0,
  }

  it("keeps the shown attention when a reply fails, and says why", () => {
    const shown = loadedBundle(empty, { issues: [], attention: [item], info: null, notes: null }, 5)
    const failed = failedBundle(shown, "attention a1 is already resolved")

    expect([failed.attention, failed.issuesNote]).toEqual([[item], "attention a1 is already resolved"])
  })

  it("keeps the shown issues, attention and notes when a reload or a Dismiss fails, and says why", () => {
    const shown = loadedBundle(empty, { issues: [issue], attention: [item], info: null, notes: "# Notes" }, 5)
    const failed = failedBundle({ ...shown, loading: true }, "vibest: timed out")

    expect([failed.issues, failed.attention, failed.notes, failed.issuesNote, failed.loading]).toEqual([
      [issue],
      [item],
      "# Notes",
      "vibest: timed out",
      false,
    ])
  })
})
