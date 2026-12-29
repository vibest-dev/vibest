import { Attention } from "@vibest/schema/attention"
import { Issue } from "@vibest/schema/issue"
import { describe, expect, it } from "vitest"

import { environmentOf, LOCAL, MINI, type SessionFields, sessionOf } from "../fakes/vibest-mock.ts"
import {
  agentCards,
  focusOf,
  mergeIssues,
  projectRows,
  type VibestAttention,
  type VibestIssue,
  waitingAgents,
  workingAgentCount,
} from "../src/project-focus.ts"
import { projectStatus } from "../src/project-status.ts"
import type { VibestSession } from "../src/vibest-model.ts"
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

it("counts terminal questions and unseen failures once, leaving out failed helpers and offline agents", () => {
  const ask: VibestAttention = {
    environmentId: LOCAL,
    attentionId: "att_1",
    projectId: "prj_1",
    sessionId: "listed",
    issueId: null,
    summary: "Pick one",
    ui: null,
    createdAt: 1,
    updatedAt: 1,
    resolvedAt: null,
  }

  const sessions = [
    makeSession({ sessionId: "listed", needs: "answer" }),
    makeSession({ sessionId: "waiting", needs: "answer" }),
    makeSession({ sessionId: "helper", status: "blocked", parentSessionId: "waiting" }),
    makeSession({ sessionId: "failure", status: "error" }),
    makeSession({ sessionId: "seen", status: "error", needs: null }),
    makeSession({ sessionId: "failed-helper", status: "error", parentSessionId: "waiting" }),
    makeSession({
      sessionId: "remote-helper",
      status: "error",
      remoteParent: { environmentId: MINI, sessionId: "elsewhere" },
    }),
    makeSession({ sessionId: "offline", status: "blocked", environmentId: MINI }),
    makeSession({ sessionId: "finished", needs: "look", status: "done" }),
    makeSession({
      sessionId: "failed-turn",
      needs: "look",
      execution: { executionId: 1, outcome: "failed", summary: "Stopped", endedAt: 1 },
    }),
  ]

  const state = { ...emptyState(""), sessions, environments: [environmentOf(MINI, "Mini", "unreachable")] }

  expect(
    waitingAgents(state, [ask, { ...ask, sessionId: "helper", attentionId: "att_2" }]).map(
      ({ session }) => session.sessionId,
    ),
  ).toEqual(["waiting", "helper", "failure", "failed-turn"])
})

it("does not count a failed helper as a root when its archived starter disappears from the tree", () => {
  const helper = makeSession({ parentSessionId: "archived", parent: null, status: "error" })

  expect(waitingAgents({ ...emptyState(""), sessions: [helper] }, [])).toEqual([])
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
        agentCards(
          projectRows({ key: "k", label: "vibest", name: "vibest", machine: null, members: [], tops: [], sessions }),
          [],
        ),
        [],
        attention,
      )

    const waiting = [root("blocked"), sub("idle")]
    const asked = [root("done"), sub("done")]
    const working = [root("done"), sub("working")]

    expect(projectStatus(waiting, 0)).toBe("blocked")
    expect(overview(waiting, []).needsYou.map((item) => item.title)).toEqual(["Root is waiting for you"])
    expect(projectStatus(asked, 0)).toBe("done")
    expect(projectStatus(asked, 1)).toBe("blocked")
    const [request] = overview(asked, [open]).needsYou

    expect(request!.title).toBe("Pick one")
    expect(projectStatus(working, 0)).toBe("working")
    expect(overview(working, []).headline).toBe("Nothing needs you. 1 working")

    for (const sessions of [waiting, asked, working, [root("error")], [sub("working")], [root("idle")]]) {
      expect(overview(sessions, []).status).toBe(projectStatus(sessions, 0))
      expect(overview(sessions, [open]).status).toBe(projectStatus(sessions, 1))
    }

    const active = makeSession({ sessionId: "a1", status: "working" })
    const askedActive = makeSession({ sessionId: "a2", status: "working" })
    const done = makeSession({ sessionId: "a3", status: "done" })

    expect(
      workingAgentCount(
        [
          { session: active, depth: 0 },
          { session: askedActive, depth: 1 },
          { session: done, depth: 1 },
        ],
        [{ ...open, sessionId: "a2" }],
      ),
    ).toBe(1)
  })
})

it("finds the issues of hundreds of agents by looking at each link of an issue once or twice", () => {
  let looks = 0

  const linked = (n: number): VibestIssue => ({
    issueId: Issue.ID.make(`iss_${String(n).padStart(12, "0")}IssueIssueIssu`),
    projectId: "prj_1",
    number: n,
    title: `Issue ${n}`,
    status: "todo",
    artifacts: [],
    sessions: [
      {
        environmentId: LOCAL,
        get sessionId() {
          looks++

          return `ses_${n}`
        },
      },
    ],
    createdAt: n,
    updatedAt: n,
  })

  const numbers = Array.from({ length: 300 }, (_, n) => n)
  const rows = numbers.map((n) => ({ session: makeSession({ sessionId: `ses_${n}` }), depth: 0 }))
  const { active } = agentCards(rows, numbers.map(linked))

  expect(looks).toBeLessThanOrEqual(600)
  expect(active.every((card) => card.issues.length === 1)).toBe(true)
})

describe("a failed agent in the Overview", () => {
  it.each([
    ["usage limit reached", "usage limit reached"],
    ["\nusage limit reached\nTry again later", "usage limit reached…"],
  ])("shows the failure until seen, even with an open attention item: %j", (summary, detail) => {
    const execution = { executionId: 1, outcome: "failed", summary, endedAt: 1 } as const

    const lines = (needs: "answer" | "look" | null) =>
      focusOf(
        agentCards([{ session: makeSession({ status: "idle", needs, execution }), depth: 0 }], []),
        [],
        [],
      ).needsYou.map((item) => [item.title, item.detail])

    expect(lines("look")).toEqual([["Coordinator stopped with an error", detail]])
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
