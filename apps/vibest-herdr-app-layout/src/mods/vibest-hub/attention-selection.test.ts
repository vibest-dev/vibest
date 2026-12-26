import { LOCAL, sessionOf } from "@vibest/state/fakes/vibest-mock"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { expect, it } from "vitest"

import { answerFor, askKey, AttentionSelection, showAttentionIssue } from "./attention-selection.ts"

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

  selection.follow([item], filled)
  selection.leave()
  expect(selection.follow([other], filled)).toBe(item)
  expect(selection.closed).toBe(true)
  selection.leave()
  expect(selection.follow([other], filled)).toBe(other)
  expect(selection.closed).toBe(false)
})

it("keeps an open form answerable when its session stops, without offering a new session", () => {
  const agent = sessionOf({ address: "terminal" })
  const group: ProjectGroup = { key: "p", label: "Project", members: [], sessions: [agent], tops: [agent] }

  expect(answerFor(group, item, false)).toMatchObject({ canAnswer: true, target: { session: agent } })
  expect(answerFor({ ...group, sessions: [], tops: [] }, item, false)).toMatchObject({ canAnswer: true, target: null })
  expect(answerFor(group, item, true).canAnswer).toBe(false)
  expect(answerFor(group, { ...item, sessionId: null }, false).canAnswer).toBe(false)
})

it("shows the issue in its project on the item's machine, whether or not its asker runs", () => {
  const group: ProjectGroup = { key: "p", label: "Project", members: [], sessions: [], tops: [] }
  const shown: string[] = []

  showAttentionIssue(
    group,
    { ...item, environmentId: "env_mini", issueId: "iss_1" },
    {
      home: ({ key }, environmentId) => shown.push(`home ${key} ${environmentId}`),
      issue: (issueId, memberKey) => shown.push(`issue ${issueId} ${memberKey}`),
    },
  )

  expect(shown).toEqual(["home p env_mini", "issue iss_1 env_mini:prj_1"])
})
