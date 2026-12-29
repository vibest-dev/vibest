import { LOCAL, sessionOf } from "@vibest/state/fakes/vibest-mock"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { expect, it } from "vitest"

import { answerFor, askKey, asksForm, AttentionSelection, showAttentionIssue } from "./attention-selection.ts"

const item: VibestAttention = {
  environmentId: LOCAL,
  projectId: "prj_1",
  sessionId: "ses_1",
  attentionId: "att_1",
  issueId: null,
  summary: "Which branch?",
  ui: { type: "a2ui", source: 'root = TextField("Branch", $/branch)' },
  createdAt: 1,
  updatedAt: 1,
  resolvedAt: null,
}

it("shows a draft closed while on Automation until the person sees the closing and leaves", () => {
  const selection = new AttentionSelection()
  const other = { ...item, attentionId: "att_2" }
  const filled = (key: string) => key === askKey(item)

  selection.follow([item], filled, () => true)
  selection.leave()
  expect(selection.follow([other], filled, () => true)).toBe(item)
  expect(selection.closed).toBe(true)
  selection.leave()
  expect(selection.follow([other], filled, () => true)).toBe(other)
  expect(selection.closed).toBe(false)
})

it("stays on a draft whose computer is away, and does not count it as closed", () => {
  const selection = new AttentionSelection()
  const other = { ...item, attentionId: "att_2" }
  const filled = (key: string) => key === askKey(item)
  let isAway = true
  const follow = (items: readonly VibestAttention[]) => selection.follow(items, filled, () => !isAway)

  follow([item])
  expect(follow([other])).toBe(item)
  expect(selection.closed).toBe(false)
  selection.leave()
  expect(follow([other])).toBe(item)
  isAway = false
  expect(follow([other, item])).toBe(item)
  expect(selection.closed).toBe(false)
})

it("keeps an open form answerable when its session stops, without offering a new session", () => {
  const agent = sessionOf({ address: "terminal" })

  const group: ProjectGroup = {
    key: "p",
    label: "Project",
    name: "Project",
    machine: null,
    members: [],
    sessions: [agent],
    tops: [agent],
  }

  expect(answerFor(group, item, false)).toMatchObject({ canAnswer: true, target: { session: agent } })
  expect(answerFor({ ...group, sessions: [], tops: [] }, item, false)).toMatchObject({ canAnswer: true, target: null })
  expect(answerFor(group, item, true)).toMatchObject({ canAnswer: false, target: null })
  expect(answerFor(group, { ...item, sessionId: null }, false).canAnswer).toBe(false)
})

it("marks an attention item as having a form only when both a form and a session are present", () => {
  expect(asksForm(item)).toBe(true)
  expect(asksForm({ ...item, sessionId: null })).toBe(false)
  expect(asksForm({ ...item, ui: null })).toBe(false)
})

it.each([
  ["a running conversation", "terminal", "conversation ses_1"],
  ["none", null, "home env_mini"],
])("shows the issue beside what the project has on the item's machine: %s", (_, address, place) => {
  const top = sessionOf({ environmentId: "env_mini", projectId: "prj_1", sessionId: "ses_1", address })

  const group: ProjectGroup = {
    key: "p",
    label: "Project",
    name: "Project",
    machine: null,
    members: [],
    sessions: [top],
    tops: [top],
  }

  const shown: string[] = []

  showAttentionIssue(group, { ...item, environmentId: "env_mini", issueId: "iss_1" }, null, {
    conversation: (_, { session }) => shown.push(`conversation ${session.sessionId}`),
    home: (_, environmentId) => shown.push(`home ${environmentId}`),
    issue: (issueId, memberKey) => shown.push(`issue ${issueId} ${memberKey}`),
  })

  expect(shown).toEqual([place, "issue iss_1 env_mini:prj_1"])
})
