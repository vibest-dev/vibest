import { describe, expect, it } from "vitest"

import {
  attentionTarget,
  chosenAttention,
  groupByProject,
  issueUpdate,
  lastReplyId,
  oneLine,
} from "../src/attention.ts"
import type { VibestAttention } from "../src/project-focus.ts"
import type { ProjectGroup } from "../src/project-groups.ts"
import { followedTop, type StartRequest } from "../src/project-page.ts"
import type { IssueUpdate, VibestProject, VibestSession } from "../src/vibest-model.ts"

const ask = (attentionId: string, projectId: string, environmentId = "env_local"): VibestAttention => ({
  attentionId,
  projectId,
  sessionId: null,
  issueId: null,
  summary: `Review ${attentionId}`,
  ui: null,
  createdAt: 0,
  updatedAt: 0,
  resolvedAt: null,
  environmentId,
})

const group = (key: string, label: string, environmentId: string, projectId: string): ProjectGroup => ({
  key,
  label,
  members: [
    {
      environmentId,
      label: null,
      machine: null,
      project: { project: { projectId } as VibestProject["project"], environmentId, changedAt: 0 },
    },
  ],
  tops: [],
  sessions: [],
})

describe("attentionTarget", () => {
  const top = (sessionId: string, environmentId: string, projectId: string, local: boolean): VibestSession => ({
    session: { sessionId, environmentId, projectId, parentSessionId: null } as VibestSession["session"],
    local,
    parent: null,
    address: `${environmentId}/${sessionId}`,
    status: "idle",
    branch: "",
  })

  const localTop = top("ses_local", "env_local", "prj_app", true)
  const miniTop = top("ses_mini", "env_mini", "prj_mini_app", false)
  const local = group("h/app", "app", "env_local", "prj_app")
  const mini = group("h/app", "app", "env_mini", "prj_mini_app")

  const app: ProjectGroup = {
    ...local,
    members: [...local.members, ...mini.members],
    tops: [localTop, miniTop],
    sessions: [localTop, miniTop],
  }

  it("opens the conversation on the item's own machine when it names no session", () => {
    expect(attentionTarget(app, ask("att_1", "prj_mini_app", "env_mini"))).toEqual({
      session: miniTop,
      environmentId: "env_mini",
      fresh: true,
    })
  })

  it("opens the named session, and the start page on its machine when that session is gone", () => {
    expect(attentionTarget(app, { ...ask("att_2", "prj_app"), sessionId: "ses_local" }).session).toBe(localTop)
    expect(attentionTarget(app, { ...ask("att_3", "prj_mini_app", "env_mini"), sessionId: "ses_gone" })).toEqual({
      session: null,
      environmentId: "env_mini",
      fresh: true,
    })
  })

  it("keeps the remote start page through the sidebar's follow step when only this machine has a conversation", () => {
    const localOnly: ProjectGroup = { ...app, tops: [localTop], sessions: [localTop] }
    const target = attentionTarget(localOnly, ask("att_4", "prj_mini_app", "env_mini"))

    const start = (fresh: boolean): StartRequest => ({
      key: localOnly.key,
      label: localOnly.label,
      fresh,
      places: [],
      environmentId: target.environmentId,
      launched: null,
      originTab: null,
    })

    expect(target.session).toBeNull()
    expect(followedTop(localOnly, start(target.fresh))).toBeNull()
    expect(followedTop(localOnly, start(false))).toBe(localTop)
  })
})

it("groups open items under the project they belong to, keeping their order", () => {
  const groups = [group("web", "Web", "env_local", "prj_1"), group("api", "API", "env_mini", "prj_2")]
  const sections = groupByProject([ask("a", "prj_1"), ask("b", "prj_2", "env_mini"), ask("c", "prj_1")], groups)

  expect(sections.map((s) => [s.group?.label, s.items.map((i) => i.attentionId)])).toEqual([
    ["Web", ["a", "c"]],
    ["API", ["b"]],
  ])
})

it("oneLine folds a multi-line summary into one line", () => {
  expect(oneLine('Neither can take this.\n\nAutomation "PR review"  failed\n')).toBe(
    'Neither can take this. Automation "PR review" failed',
  )
})

describe("chosenAttention", () => {
  it("keeps the selected item when a newer one arrives", () => {
    expect(chosenAttention(["env:new", "env:a", "env:b"], "env:b")).toBe("env:b")
  })

  it("falls back to the first item once the selected one leaves the list", () => {
    expect(chosenAttention(["env:a", "env:c"], "env:b")).toBe("env:a")
  })

  it("picks the first item when nothing is selected", () => {
    expect(chosenAttention(["env:a", "env:b"], null)).toBe("env:a")
  })
})

describe("lastReplyId", () => {
  const reply = (sessionId: string, id: string) => ({
    environmentId: "env_local",
    sessionId,
    reply: { id, created: 0, reply: `Reply ${id}` },
  })

  const ref = { environmentId: "env_local", sessionId: "ses_1" }

  it("changes when the same session replies again", () => {
    const before = [reply("ses_1", "r1"), reply("ses_2", "r2")]

    expect(lastReplyId(before, ref)).toBe("r1")
    expect(lastReplyId([...before, reply("ses_1", "r3")], ref)).toBe("r3")
  })

  it("is null before the session replied", () => {
    expect(lastReplyId([reply("ses_2", "r2")], ref)).toBeNull()
  })
})

describe("issueUpdate", () => {
  const update = (issueId: string, status: "todo" | "in_progress", environmentId = "env_local"): IssueUpdate => ({
    issueId,
    projectId: "prj_1",
    number: 7,
    title: "Fix it",
    status,
    sessions: [],
    artifacts: [],
    createdAt: 0,
    updatedAt: 0,
    environmentId,
  })

  it("returns the feed's copy of the item's issue", () => {
    const item = { ...ask("att_1", "prj_1"), issueId: "iss_1" }

    expect(issueUpdate([update("iss_2", "todo"), update("iss_1", "in_progress")], item)?.status).toBe("in_progress")
  })

  it("ignores the same issue id on another environment", () => {
    const item = { ...ask("att_1", "prj_1"), issueId: "iss_1" }

    expect(issueUpdate([update("iss_1", "in_progress", "env_other")], item)).toBeNull()
  })
})
