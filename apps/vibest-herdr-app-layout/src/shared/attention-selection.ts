import type { AgentQuestion, OpenRequest, Waiting } from "@vibest/state/asked"
import { attentionTarget } from "@vibest/state/attention"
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
