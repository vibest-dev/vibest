import type { AgentQuestion, OpenRequest, Request, Waiting } from "@vibest/state/asked"
import { attentionTarget, oneLine } from "@vibest/state/attention"
import { attentionLinks, plainLinks } from "@vibest/state/attention-links"
import type { SavedQuestion } from "@vibest/state/panel-state"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { sessionKey } from "@vibest/state/vibest-model"

export const askKey = (
  item: Pick<VibestAttention, "environmentId" | "attentionId"> | AgentQuestion | OpenRequest,
): string => {
  if ("attentionId" in item) return `${item.environmentId}:${item.attentionId}`
  const session = "agent" in item ? item.agent.session : item

  return `${sessionKey(session)}:${item.requestId ?? ""}`
}

export const savedQuestionOf = (item: Waiting): SavedQuestion =>
  "agent" in item ? [item.environmentId, item.agent.session.sessionId] : [item.environmentId, item.attentionId]

export const sameSavedQuestion = (a: SavedQuestion | null | undefined, b: SavedQuestion | null | undefined): boolean =>
  a != null && b != null && a[0] === b[0] && a[1] === b[1]

export const chosenOf = (items: readonly Waiting[], selected: string | null): Waiting | null => {
  if (selected === null) return null

  const wasUnread = selected.endsWith(":")

  return (
    items.find((item) => askKey(item) === selected) ??
    items.find((item) => wasUnread && askKey(item).startsWith(selected)) ??
    null
  )
}

export const asksForm = (item: Pick<VibestAttention, "ui" | "sessionId">): boolean =>
  item.ui?.type === "a2ui" && item.sessionId !== null

export const plainTitleOf = (item: Waiting): string =>
  ("agent" in item ? oneLine(item.summary) : plainLinks(item.summary)) || "Attention"

export const shouldShowPlainSummary = (summary: string, title: string): boolean => {
  const trimmed = summary.trim()

  if (trimmed === "") return false

  return attentionLinks([trimmed]).length > 0 || trimmed.includes("\n") || oneLine(trimmed) !== title
}

export const subagentOf = (item: Waiting, request: Request | undefined): string | null => {
  if (!("agent" in item) || !request) return null

  return "fields" in request ? (request.metadata.subagent ?? null) : (request.subagent ?? null)
}

export const answerFor = (group: ProjectGroup | null, item: VibestAttention, disconnected: boolean) => {
  const context =
    group?.sessions.find(
      ({ session }) => session.environmentId === item.environmentId && session.sessionId === item.sessionId,
    )?.session ?? null

  const target = group === null || item.sessionId === null ? null : attentionTarget(group, item)

  return {
    context,
    canAnswer: !disconnected && item.sessionId !== null,
    target: !disconnected && target?.session ? target : null,
  }
}
