import {
  attentionTarget,
  chosenAttention,
  groupByProject,
  issueUpdate,
  lastReplyId,
  oneLine,
} from "../../src/attention.ts"
import type { VibestAttention } from "../../src/project-focus.ts"
import { type IssueUpdate, type SessionRef, sessionKey, type SessionReply } from "../../src/vibest-model.ts"
import { id, issue, LOCAL, MINI } from "../scenarios.ts"
import { answers } from "./case.ts"
import { groupOf, groupsOf, type Scenario, sessionRef } from "./scenario.ts"

const ask = (n: number, over: Partial<VibestAttention> = {}): VibestAttention => ({
  attentionId: id("att", n),
  projectId: id("prj", 1),
  sessionId: null,
  issueId: null,
  summary: `Question ${n}`,
  ui: null,
  createdAt: 1,
  updatedAt: 1,
  resolvedAt: null,
  environmentId: LOCAL,
  ...over,
})

const groups = answers("groupByProject", (i: { items: readonly VibestAttention[]; scenario: Scenario }) =>
  groupByProject(i.items, groupsOf(i.scenario)).map(({ group, items }) => ({
    project: group?.label ?? null,
    items: items.map((item) => item.attentionId),
  })),
)

const opens = answers("attentionTarget", (i: { scenario: Scenario; project: string; item: VibestAttention }) => {
  const { session, environmentId, fresh } = attentionTarget(groupOf(i.scenario, i.project), i.item)

  return { session: session && sessionKey(session.session), environmentId, fresh }
})

const chosen = answers("chosenAttention", (i: { keys: readonly string[]; selected: string | null }) =>
  chosenAttention(i.keys, i.selected),
)

const reply = answers("lastReplyId", (i: { replies: readonly SessionReply[]; session: SessionRef }) =>
  lastReplyId(i.replies, i.session),
)

const update = answers(
  "issueUpdate",
  (i: { updates: readonly IssueUpdate[]; item: VibestAttention }) => issueUpdate(i.updates, i.item)?.status ?? null,
)

const line = answers("oneLine", (i: { text: string }) => oneLine(i.text))

const FOCUS = { scenario: "focus", project: "h/focus" } as const

const said = (n: number, replyId: string): SessionReply => ({
  ...sessionRef(n),
  reply: { id: replyId, created: n, reply: "Done" },
})

export const attention = () => [
  groups("questions are listed under their project, on whatever machine it is; an unknown project has its own list", {
    items: [ask(1), ask(2, { projectId: id("prj", 99) }), ask(3, { environmentId: MINI, projectId: id("prj", 2) })],
    scenario: "machines",
  }),
  opens("Open session opens the session that asked", {
    ...FOCUS,
    item: ask(1, { projectId: id("prj", 12), sessionId: sessionRef(31).sessionId }),
  }),
  opens("without one, the main session of the project", {
    scenario: "focus",
    project: "h/quiet",
    item: ask(1, { projectId: id("prj", 13) }),
  }),
  opens("with the project on two machines, the main session on the machine of the question", {
    scenario: "machines",
    project: "github.com/acme/vibest",
    item: ask(1, { environmentId: MINI, projectId: id("prj", 2) }),
  }),
  opens("when that session is gone, the start page of the project on the machine of the question", {
    ...FOCUS,
    item: ask(1, { projectId: id("prj", 12), sessionId: id("ses", 99) }),
  }),
  chosen("the selected question stays selected when a newer one arrives", { keys: ["new", "a", "b"], selected: "b" }),
  chosen("the first is selected once it is answered", { keys: ["a", "c"], selected: "b" }),
  reply("the newest answer of the session", {
    replies: [said(1, "r1"), said(2, "r2"), said(1, "r3")],
    session: sessionRef(1),
  }),
  reply("a session that has not answered", { replies: [said(2, "r2")], session: sessionRef(1) }),
  update("the issue of a question follows its status", {
    updates: [
      { ...issue(1, 1, "todo", []), environmentId: LOCAL },
      { ...issue(2, 1, "in_progress", []), environmentId: LOCAL },
    ],
    item: ask(1, { issueId: id("iss", 2) }),
  }),
  update("an issue with the same id on another machine is not it", {
    updates: [{ ...issue(1, 1, "in_progress", []), environmentId: MINI }],
    item: ask(1, { issueId: id("iss", 1) }),
  }),
  line("a question of several lines is listed on one", {
    text: 'Neither can take this.\n\nAutomation "PR review"  failed\n',
  }),
]
