import type { Attention } from "@vibest/schema/attention"
import { EventStream } from "@vibest/schema/event-stream"
import type { Issue } from "@vibest/schema/issue"
import type { Project } from "@vibest/schema/project"
import type { Session } from "@vibest/schema/session"
import { Transcript } from "@vibest/schema/transcript"
import { LOCAL, sessionOf } from "@vibest/state/fakes/vibest-mock"
import { Schema } from "effect"

export { LOCAL }

export const PROJECT = "prj_000000000001TestTestTestTe"

export const ASKER = "ses_000000000001TestTestTestTe"

export const STUCK = "ses_000000000002TestTestTestTe"

export const RUNNER = "ses_000000000003TestTestTestTe"

export const FINISHER = "ses_000000000004TestTestTestTe"

export const ASK = "att_000000000001TestTestTestTe"

export const REVIEW = "iss_000000000002TestTestTestTe"

export const project: typeof Project.Info.Encoded = {
  projectId: PROJECT,
  directory: "/work/vibest",
  archivedAt: null,
  repositories: [{ path: "/work/vibest", identity: "github.com/acme/vibest" }],
}

const session = (sessionId: string, title: string, activeAt: number) =>
  sessionOf({
    sessionId,
    projectId: PROJECT,
    environmentId: LOCAL,
    title,
    harness: "pi",
    directory: "/work/vibest",
    state: "running",
    createdAt: 1,
    activeAt,
  }).session

export const sessions = [
  session(ASKER, "Spec writer", 40),
  session(STUCK, "Stuck helper", 30),
  {
    ...session(RUNNER, "Runner", 20),
    execution: { executionId: 1, outcome: "completed" as const, summary: "Rebased onto main", endedAt: 15 },
  },
  session(FINISHER, "Finisher", 10),
]

const status = (sessionId: string, value: typeof Session.Status.Encoded.status): typeof Session.Status.Encoded => ({
  environmentId: LOCAL,
  sessionId,
  status: value,
  git: null,
})

export const statuses = {
  [ASKER]: status(ASKER, "working"),
  [STUCK]: status(STUCK, "blocked"),
  [RUNNER]: status(RUNNER, "working"),
  [FINISHER]: status(FINISHER, "idle"),
}

export const issue = (
  number: number,
  title: string,
  state: Issue.Status,
  linked: string,
): typeof Issue.Info.Encoded => ({
  issueId: `iss_${String(number).padStart(12, "0")}TestTestTestTe`,
  projectId: PROJECT,
  number,
  title,
  status: state,
  sessions: [{ environmentId: LOCAL, sessionId: linked }],
  artifacts: [],
  createdAt: 1,
  updatedAt: 1,
})

export const issues = [issue(1, "Live state", "in_progress", RUNNER), issue(2, "Web UI spec", "in_review", FINISHER)]

export const ask: typeof Attention.Info.Encoded = {
  attentionId: ASK,
  projectId: PROJECT,
  sessionId: ASKER,
  issueId: null,
  summary: "Approve the web UI spec?",
  ui: null,
  createdAt: 5,
  updatedAt: 5,
  resolvedAt: null,
}

const page = <T>(data: readonly T[]) => ({ data, cursor: {} })

export const PEER = "981fde06-f4b0-4c6f-be1b-ee0aa9d668cc"

export const peer = {
  name: "m1",
  environmentId: PEER,
  target: { type: "ssh", destination: "m1" },
  status: "connected",
  kind: "laptop",
  version: "test",
  runtimes: [],
  here: [],
  notes: [],
}

export const AUTOMATION = "aut_000000000001TestTestTestTe"

export const automation = {
  automationId: AUTOMATION,
  name: "PR gate",
  projectId: PROJECT,
  actor: { type: "user" },
  trigger: { type: "every", every: "5m" },
  timeZone: "UTC",
  action: { type: "prompt", prompt: "Check the PR" },
  status: "active",
  nextDueAt: 4_000_000_000_000,
  runCount: 3,
  failures: 0,
  lastOutcome: "fired",
  createdAt: 1,
  updatedAt: 1,
}

export const usage = (percent: number) =>
  page([
    {
      harness: "claude",
      provider: "",
      account: { type: "subscription", plan: "max" },
      limits: [
        { window: "5h", percent, status: percent >= 100 ? "limited" : "available", resetAt: 9 },
        { window: "7d", percent: 12.5, status: "available", resetAt: 9 },
      ],
      updatedAt: 1,
    },
    { harness: "pi", provider: "anthropic", account: { type: "none" }, limits: [], updatedAt: 1 },
  ])

export const recorded = () =>
  new Map<string, object>(
    Object.entries({
      "GET /api/environment": { environmentId: LOCAL, guests: [], ...page([]) },
      "GET /api/project": page([project]),
      "GET /api/session": { ...page(sessions), environments: [] },
      "GET /api/session/status": statuses,
      "GET /api/harness": page([]),
      "GET /api/server/ping": { version: "test" },
      "GET /api/attention": page([ask]),
      "GET /api/issue": page(issues),
      "POST /api/attention/resolve": page([{ ...ask, resolvedAt: 9 }]),
      "GET /api/automation": page([automation]),
      "GET /api/experimental/usage": usage(42),
      [`POST /api/automation/${AUTOMATION}/pause`]: { ...automation, status: "paused" },
    }),
  )

const decode = Schema.decodeUnknownSync(EventStream.Item)

export const connected = (n: number, environmentId = LOCAL) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId,
    type: "server.connected",
    data: { stream: `s${n}` },
  })

const changed = (type: "session.transcript.changed" | "session.chat.changed") => (n: number, sessionId: string) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: LOCAL,
    type,
    data: { sessionId },
  })

export const transcriptChanged = changed("session.transcript.changed")
export const chatChanged = changed("session.chat.changed")

export const queueChanged = (n: number, sessionId: string) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: LOCAL,
    type: "session.inbox.dropped",
    durable: { aggregateId: sessionId, seq: n, version: 1 },
    data: { sessionId, messageId: 7, reason: "taken back" },
  })

type Part = typeof Transcript.Part.Encoded

type Message = typeof Transcript.Message.Encoded

export const say = (id: string, role: Message["role"], ...parts: Part[]): Message => ({
  id,
  role,
  metadata: { harness: "pi" },
  parts,
})

export const text = (value: string): Part => ({ type: "text", text: value })

export const tool = (ref: string, toolName: string, title: string, output: string | null = null): Part => ({
  type: "dynamic-tool",
  toolName,
  toolCallId: ref,
  input: { path: title },
  state: "output-available",
  output,
  callProviderMetadata: { vibest: { ref, size: 10, title, kind: "other" } },
})

export const runningTool = (ref: string, toolName: string, title: string): Part => ({
  type: "dynamic-tool",
  toolName,
  toolCallId: ref,
  input: { path: title },
  state: "input-available",
  callProviderMetadata: { vibest: { ref, size: 10, title, kind: "other" } },
})

export const thought = (ref: string): Part => ({
  type: "reasoning",
  text: "",
  providerMetadata: { vibest: { ref, size: 10 } },
})

export const edited = (toolCallId: string, path: string, added: number, removed: number): Part => ({
  type: "data-vibest-edit",
  data: { toolCallId, path, added, removed },
})

export const notice = (value: string): Part => ({
  type: "data-vibest-notice",
  data: { kind: "compacted", text: value },
})

export const transcriptPage = (
  messages: readonly Message[],
  cursor: { before?: string; after?: string },
  replaced = false,
): typeof Transcript.Page.Encoded => ({
  messages,
  turns: [],
  cursor: { before: cursor.before ?? null, after: cursor.after ?? null },
  replaced,
})

export const issueUpdated = (n: number, next: typeof Issue.Info.Encoded) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: LOCAL,
    type: "issue.updated",
    data: { issue: next },
  })

export const environmentUpdated = (n: number, environment: typeof peer) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: LOCAL,
    type: "environment.updated",
    data: { environment },
  })

export const attentionUpdated = (n: number, next: typeof Attention.Info.Encoded) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: LOCAL,
    type: "attention.updated",
    data: { attention: next },
  })

export const automationUpdated = (n: number, next: typeof automation) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: LOCAL,
    type: "automation.updated",
    data: { automation: next },
  })

export const automationRemoved = (n: number, automationId: string) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: LOCAL,
    type: "automation.removed",
    data: { automationId, projectId: automation.projectId },
  })

export const sessionUpdated = (n: number, next: (typeof sessions)[number]) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: next.environmentId,
    type: "session.updated",
    data: { session: next },
  })

export const unsupportedPage = (harness: string): typeof Transcript.Page.Encoded => ({
  messages: [
    {
      id: "unsupported",
      role: "assistant",
      metadata: { harness },
      parts: [Transcript.notice("unsupported", `vibest cannot read ${harness} transcripts yet`)],
    },
  ],
  turns: [],
  cursor: { before: null, after: null },
  replaced: false,
})

export const turnEnded = (n: number, sessionId: string, reply: string) =>
  decode({
    eventId: `evt_${String(n).padStart(12, "0")}TestTestTestTe`,
    createdAt: n,
    environmentId: LOCAL,
    type: "session.execution.completed",
    durable: { aggregateId: sessionId, seq: n, version: 1 },
    data: { sessionId, executionId: n, reply },
  })

export const withPeer = () => {
  const answers = recorded()

  answers.set("GET /api/environment", { environmentId: LOCAL, data: [peer], guests: [], cursor: {} })

  return answers
}
