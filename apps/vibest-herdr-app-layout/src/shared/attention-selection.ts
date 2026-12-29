import type { AgentQuestion, OpenRequest, Waiting } from "@vibest/state/asked"
import { attentionTarget } from "@vibest/state/attention"
import type { VibestAttention } from "@vibest/state/project-focus"
import { mainSession, type ProjectGroup } from "@vibest/state/project-groups"
import { sameSession, sessionKey, type SessionRef, type VibestSession } from "@vibest/state/vibest-model"

export const askKey = (
  item: Pick<VibestAttention, "environmentId" | "attentionId"> | AgentQuestion | OpenRequest,
): string => {
  if ("attentionId" in item) return `${item.environmentId}:${item.attentionId}`
  const session = "agent" in item ? item.agent.session : item

  return `${sessionKey(session)}:${item.requestId ?? ""}`
}

export class AttentionSelection {
  selected: string | null = null
  last: Waiting | null = null
  closed = false

  leave(): void {
    if (this.closed) this.last = null
  }

  follow(
    items: readonly Waiting[],
    filled: (key: string) => boolean,
    isClosed: (item: Waiting) => boolean,
  ): Waiting | undefined {
    const selected = items.find((item) => askKey(item) === this.selected)

    const kept =
      !selected && this.last && askKey(this.last) === this.selected && filled(this.selected) ? this.last : null

    const chosen = kept ?? selected ?? items[0]

    this.closed = kept !== null && isClosed(kept)
    this.last = chosen ?? null
    this.selected = chosen ? askKey(chosen) : null

    return chosen
  }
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

export const showAttentionIssue = (
  group: ProjectGroup,
  { environmentId, projectId, issueId }: VibestAttention,
  lastShown: SessionRef | null,
  show: {
    conversation(group: ProjectGroup, top: VibestSession): void
    home(group: ProjectGroup, environmentId: string): void
    issue(issueId: string, memberKey: string): void
  },
): void => {
  if (issueId === null) return

  const running = group.tops.filter(
    ({ address, session }) =>
      address !== null && session.environmentId === environmentId && session.projectId === projectId,
  )

  const top = running.find((s) => lastShown !== null && sameSession(s.session, lastShown)) ?? mainSession(running)

  if (top) show.conversation(group, top)
  else show.home(group, environmentId)

  show.issue(issueId, `${environmentId}:${projectId}`)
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
