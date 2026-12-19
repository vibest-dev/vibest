import { Attention } from "@vibest/schema/attention"
import { Issue } from "@vibest/schema/issue"
import { describe, expect, it } from "vitest"

import { LOCAL, type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import {
  agentCards,
  focusOf,
  mergeIssues,
  projectRows,
  type VibestAttention,
  type VibestIssue,
  type VibestIssueStatus,
} from "../src/project-focus.ts"
import { projectStatus } from "../src/project-status.ts"
import type { VibestSession } from "../src/vibest-model.ts"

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

  it("orders agents by their own status, the stuck first, and sets the finished ones apart", () => {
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

    const cards = agentCards(rows, [issue(2, ["a"]), issue(1, ["b"]), issue(3, ["a"])])

    expect(cards.active.map((card) => card.session.session.sessionId)).toEqual(["d", "b"])
    expect(cards.finished.map((card) => card.session.session.sessionId)).toEqual(["c", "a"])
    expect(cards.finished[0]).toMatchObject({ startedBy: "Helper B", issues: [], role: "coordinator" })
    expect(cards.active[1]?.issues.map((each) => each.number)).toEqual([1])
    expect(cards.finished[1]).toMatchObject({ startedBy: null, role: "helper" })
    expect(cards.finished[1]?.issues.map((each) => each.number)).toEqual([2, 3])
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
      agentCards([...rows, row("i", "Old", "idle"), row("r", "Runner", "working")], issues),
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
      focusOf(
        agentCards(projectRows({ key: "k", label: "vibest", members: [], tops: [], sessions }), []),
        [],
        attention,
      )

    const waiting = [root("blocked"), sub("idle")]
    const asked = [root("done"), sub("done")]
    const working = [root("done"), sub("working")]

    expect(projectStatus(waiting, 0)).toBe("blocked")
    expect(overview(waiting, []).needsYou.map((item) => item.title)).toEqual(["Root is waiting for you"])
    expect(projectStatus(asked, 1)).toBe("blocked")
    const [request] = overview(asked, [open]).needsYou

    expect(request!.title).toBe("Pick one")
    expect(projectStatus(working, 0)).toBe("working")
    expect(overview(working, []).headline).toBe("Nothing needs you. 1 working")

    for (const sessions of [waiting, asked, working, [root("error")], [sub("working")], [root("idle")]]) {
      expect(overview(sessions, []).status).toBe(projectStatus(sessions, 0))
      expect(overview(sessions, [open]).status).toBe(projectStatus(sessions, 1))
    }
  })

  it("says so when nothing needs the person", () => {
    const quiet = focusOf(agentCards([row("r", "Runner", "working"), row("i", "Old", "idle")], []), [], [])

    expect(quiet.headline).toBe("Nothing needs you. 1 working")
    expect(focusOf(agentCards([row("i", "Old", "idle")], []), [], []).headline).toBe("Nothing needs you")
  })
})

describe("mergeIssues", () => {
  const issue = (number: number, title: string, updatedAt: number): VibestIssue => ({
    issueId: Issue.ID.make(`iss_${String(number).padStart(12, "0")}IssueIssueIssu`),
    projectId: "prj_1",
    number,
    title,
    status: "todo",
    sessions: [],
    artifacts: [],
    createdAt: 1,
    updatedAt,
  })

  it("takes newer updates and keeps the list when nothing is newer", () => {
    const own = [issue(1, "Old", 1), issue(2, "Kept", 5)]

    expect(mergeIssues(own, [issue(1, "New", 2), issue(3, "Added", 1)]).map((each) => each.title)).toEqual([
      "Kept",
      "New",
      "Added",
    ])
    expect(mergeIssues(own, [issue(2, "Stale", 5)])).toBe(own)
  })
})
