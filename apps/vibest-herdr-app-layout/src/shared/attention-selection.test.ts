import type { AgentQuestion, Request } from "@vibest/state/asked"
import { LOCAL, sessionOf } from "@vibest/state/fakes/vibest-mock"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { expect, it } from "vitest"

import { answerFor, asksForm, plainTitleOf, shouldShowPlainSummary, subagentOf } from "./attention-selection.ts"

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

it("strips Markdown link destinations from plain titles and hides redundant single-line summaries", () => {
  const withLink: VibestAttention = {
    ...item,
    ui: null,
    summary: "Should we keep the redirect? Check [README.md](README.md) before deciding.",
  }

  const plainOneLine: VibestAttention = {
    ...item,
    ui: null,
    summary: "Confirm the v2_stock_cache TTL before launch",
  }

  const multiLine: VibestAttention = {
    ...item,
    ui: null,
    summary: "Confirm rollout\nCheck both regions.",
  }

  const linkTitle = plainTitleOf(withLink)
  const plainTitle = plainTitleOf(plainOneLine)
  const multiTitle = plainTitleOf(multiLine)

  expect(linkTitle).toBe("Should we keep the redirect? Check README.md before deciding.")
  expect(plainTitle).toBe("Confirm the v2_stock_cache TTL before launch")
  expect(shouldShowPlainSummary(plainOneLine.summary, plainTitle)).toBe(false)
  expect(shouldShowPlainSummary(withLink.summary, linkTitle)).toBe(true)
  expect(shouldShowPlainSummary(multiLine.summary, multiTitle)).toBe(true)
  expect(shouldShowPlainSummary("", "Attention")).toBe(false)
})

it("names the subagent from a permission or form request", () => {
  const asked: AgentQuestion = {
    agent: sessionOf({ sessionId: "ses_1" }),
    requestId: "perm_1",
    environmentId: LOCAL,
    projectId: "prj_1",
    updatedAt: 1,
    summary: "Run a command",
    facts: [],
    more: null,
  }

  const permission: Request = {
    id: "perm_1",
    action: "command",
    title: "ls",
    detail: "ls",
    facts: [],
    always: null,
    subagent: "Explore",
  }

  const form: Request = {
    id: "form_1",
    title: "Pick",
    metadata: { kind: "question", subagent: "Reviewer" },
    facts: [],
    fields: [],
  }

  const plainPermission: Request = {
    id: "perm_2",
    action: "command",
    title: "ls",
    detail: "ls",
    facts: [],
    always: null,
  }

  expect(subagentOf(asked, permission)).toBe("Explore")
  expect(subagentOf(asked, form)).toBe("Reviewer")
  expect(subagentOf(asked, plainPermission)).toBeNull()
  expect(subagentOf(item, permission)).toBeNull()
})
