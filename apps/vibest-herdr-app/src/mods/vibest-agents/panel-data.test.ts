import { describe, expect, it } from "vitest"

import type { ProjectGroup } from "../../shared/project-groups.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import type { VibestTask, VibestTaskStatus } from "../../shared/vibest-source.ts"
import {
  activeProjectMember,
  artifactRelPath,
  isMarkdownFile,
  notesDocumentList,
  partitionTasks,
  sessionChipInfo,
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

const makeTask = (number: number, status: VibestTaskStatus, overrides: Partial<VibestTask> = {}): VibestTask => ({
  id: `tsk_${number}`,
  projectId: "prj_1",
  number,
  title: `Task ${number}`,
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
      project: { id: "prj_local", machine: "local", directory: "/local/vibest", activity: "idle", repositories: [] },
    },
    {
      machine: "mac-mini",
      project: {
        id: "prj_remote",
        machine: "mac-mini",
        directory: "/remote/vibest",
        activity: "working",
        repositories: [],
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

  it("partitions tasks into priority-sorted active and recency-sorted completed lists", () => {
    const tasks = [
      makeTask(1, "done", { updatedAt: 200 }),
      makeTask(2, "backlog"),
      makeTask(3, "in_review"),
      makeTask(4, "in_progress"),
      makeTask(5, "blocked"),
      makeTask(6, "todo"),
      makeTask(7, "canceled", { updatedAt: 500 }),
      makeTask(8, "in_progress"),
    ]

    const { active, completed } = partitionTasks(tasks)

    expect(active.map((t) => `${t.number}:${t.status}`)).toEqual([
      "5:blocked",
      "4:in_progress",
      "8:in_progress",
      "3:in_review",
      "6:todo",
      "2:backlog",
    ])
    expect(completed.map((t) => `${t.number}:${t.status}`)).toEqual(["7:canceled", "1:done"])
  })

  it("detects markdown filenames and extracts relative artifact paths", () => {
    expect(isMarkdownFile("notes.md")).toBe(true)
    expect(isMarkdownFile("docs/SPEC.MARKDOWN")).toBe(true)
    expect(isMarkdownFile("report.mdx")).toBe(true)
    expect(isMarkdownFile("data.json")).toBe(false)

    expect(artifactRelPath("artifacts/plan.md")).toBe("plan.md")
    expect(artifactRelPath("./artifacts/reports/summary.md")).toBe("reports/summary.md")
    expect(artifactRelPath("https://github.com/vibest-dev/vibest/pull/1")).toBeNull()
    expect(artifactRelPath("artifacts/")).toBeNull()
    expect(artifactRelPath("README.md")).toBeNull()
  })

  it("builds a deduplicated document list starting with notes.md plus listed and task-referenced artifacts", () => {
    const tasks = [
      makeTask(1, "in_progress", {
        artifacts: ["artifacts/plan.md", "artifacts/extra.md", "https://example.com/pr"],
      }),
    ]

    expect(notesDocumentList(["plan.md", "spec.txt"], tasks)).toEqual([
      { id: "notes.md", label: "notes.md", relPath: null },
      { id: "plan.md", label: "plan.md", relPath: "plan.md" },
      { id: "spec.txt", label: "spec.txt", relPath: "spec.txt" },
      { id: "extra.md", label: "extra.md", relPath: "extra.md" },
    ])
  })

  it("resolves session chips from group sessions with short id fallback", () => {
    const s = makeSession({ id: "ses_abc123456789", name: "Builder" })

    expect(sessionChipInfo("ses_abc123456789", [s])).toEqual({ session: s, label: "Builder" })
    expect(sessionChipInfo("ses_missing99999", [s])).toEqual({ session: null, label: "ses_missin" })
  })
})
