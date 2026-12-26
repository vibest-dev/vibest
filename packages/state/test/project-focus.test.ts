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

describe("focusOf", () => {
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
    expect(projectStatus(working, 0)).toBe("done")
    expect(overview(working, []).headline).toBe("Nothing needs you. 1 working")

    for (const sessions of [waiting, asked, working, [root("error")], [sub("working")], [root("idle")]]) {
      expect(overview(sessions, []).status).toBe(projectStatus(sessions, 0))
      expect(overview(sessions, [open]).status).toBe(projectStatus(sessions, 1))
    }
  })
})

describe("a failed agent in the Overview", () => {
  it("stopped with an error, and why, until it was seen, also with an open attention item", () => {
    const execution = {
      executionId: 1,
      outcome: "failed",
      summary: "\nusage limit reached\nTry again later",
      endedAt: 1,
    } as const

    const lines = (needs: "answer" | "look" | null) =>
      focusOf(
        agentCards([{ session: makeSession({ status: "idle", needs, execution }), depth: 0 }], []),
        [],
        [],
      ).needsYou.map((item) => [item.title, item.detail])

    expect(lines("look")).toEqual([["Coordinator stopped with an error", "usage limit reached"]])
    expect(lines("answer")).toEqual(lines("look"))
    expect(lines(null)).toEqual([])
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
