import type { AgentStatus } from "@vibest/schema/session"

import { type Activity, loudest, shownStatus, type VibestSession } from "./vibest-model.ts"

export const projectStatus = (sessions: readonly VibestSession[], openAttention: number): Activity =>
  openAttention > 0 ? "blocked" : loudest(sessions.map(shownStatus))

export const INBOX_ORDER = ["needs-you", "done", "working", "idle"] as const

export type InboxGroup = (typeof INBOX_ORDER)[number]

const INBOX: Readonly<Record<AgentStatus, InboxGroup>> = {
  blocked: "needs-you",
  error: "needs-you",
  done: "done",
  working: "working",
  idle: "idle",
  unknown: "idle",
}

export const INBOX_LABEL: Readonly<Record<InboxGroup, string>> = {
  "needs-you": "Needs you",
  done: "Done",
  working: "Working",
  idle: "Idle",
}

export const inboxGroup = (status: AgentStatus, seen: boolean): InboxGroup =>
  INBOX[status] === "done" && seen ? "idle" : INBOX[status]

export interface AskOf {
  readonly environmentId: string
  readonly sessionId: string | null
}

export const agentInbox = (session: VibestSession, seen: boolean, asks: readonly AskOf[]): InboxGroup =>
  asks.some((ask) => ask.sessionId === session.session.sessionId && ask.environmentId === session.session.environmentId)
    ? "needs-you"
    : inboxGroup(shownStatus(session), seen)

export const inboxRank = (group: InboxGroup): number => INBOX_ORDER.indexOf(group)

export const firstInbox = (groups: readonly InboxGroup[]): InboxGroup =>
  groups.reduce<InboxGroup>((best, group) => (inboxRank(group) < inboxRank(best) ? group : best), "idle")
