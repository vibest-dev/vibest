import type { Automation } from "@vibest/schema/automation"
import type { VibestAttention } from "@vibest/state/project-focus"
import { mainSession, type ProjectGroup } from "@vibest/state/project-groups"
import {
  type IssueUpdate,
  relativeTime,
  sameSession,
  type SessionRef,
  type SessionReply,
} from "@vibest/state/vibest-model"

import type { HubAutomation } from "../../shared/hub-data.ts"
import type { SessionOrStart } from "../../shared/project-page.ts"

const UNITS = new Map([
  ["ms", "millisecond"],
  ["s", "second"],
  ["m", "minute"],
  ["h", "hour"],
  ["d", "day"],
])

export const durationText = (every: string): string => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)\s*$/i.exec(every)
  const unit = match ? UNITS.get(match[2]!.toLowerCase()) : undefined

  if (!match || unit === undefined) return every.trim()

  return `${match[1]} ${unit}${match[1] === "1" ? "" : "s"}`
}

export const triggerLabel = (trigger: typeof Automation.Trigger.Encoded): string => {
  if (trigger.type === "every") return `Every ${durationText(trigger.every)}`

  if (trigger.type === "cron") return `Cron ${trigger.cron}`

  if (trigger.type === "at") return `At ${trigger.at.replace("T", " ")}`

  return `On ${trigger.server} ${trigger.event}`
}

export const STATUS_TEXT = new Map<HubAutomation["status"], string>([
  ["active", "Active"],
  ["paused", "Paused"],
  ["done", "Done"],
])

export const nextRun = (automation: HubAutomation, now: number): string => {
  if (automation.status !== "active" || automation.nextDueAt === undefined) return "—"

  const left = relativeTime(now, automation.nextDueAt)

  return left === "now" ? "Now" : `in ${left}`
}

export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()

export const actionText = ({ action }: HubAutomation): string =>
  action.type === "prompt" ? oneLine(action.prompt) : (action.codeFile ?? "Code")

export interface AttentionGroup {
  readonly key: string
  readonly group: ProjectGroup | null
  readonly items: readonly VibestAttention[]
}

const placeKey = (environmentId: string, projectId: string): string => `${environmentId}:${projectId}`

export const groupAttention = (
  items: readonly VibestAttention[],
  groups: readonly ProjectGroup[],
): AttentionGroup[] => {
  const groupOf = new Map(
    groups.flatMap((g) => g.members.map((m) => [placeKey(m.environmentId, m.project.project.projectId), g] as const)),
  )

  const byKey = new Map<string, { group: ProjectGroup | null; items: VibestAttention[] }>()

  for (const item of items) {
    const group = groupOf.get(placeKey(item.environmentId, item.projectId)) ?? null
    const key = group?.key ?? placeKey(item.environmentId, item.projectId)
    const found = byKey.get(key)

    if (found) found.items.push(item)
    else byKey.set(key, { group, items: [item] })
  }

  return [...byKey].map(([key, value]) => ({ key, ...value }))
}

export const attentionTarget = (group: ProjectGroup, item: VibestAttention): SessionOrStart => {
  const here = group.sessions.filter(
    (s) =>
      s.session.environmentId === item.environmentId && s.session.projectId === item.projectId && s.address !== null,
  )

  const session =
    item.sessionId === null
      ? mainSession(group.tops.filter((s) => here.includes(s)))
      : (here.find((s) => s.session.sessionId === item.sessionId) ?? null)

  return { session, environmentId: item.environmentId, fresh: true }
}

export const projectLabel = (projectId: string, environmentId: string, groups: readonly ProjectGroup[]): string =>
  groups.find((g) =>
    g.members.some((m) => m.environmentId === environmentId && m.project.project.projectId === projectId),
  )?.label ?? projectId

export const chosenAttention = (keys: readonly string[], selected: string | null): string | null =>
  selected !== null && keys.includes(selected) ? selected : (keys[0] ?? null)

export const lastReplyId = (replies: readonly SessionReply[], ref: SessionRef): string | null => {
  const mine = replies.filter((r) => sameSession(r, ref))

  return mine.length === 0 ? null : mine[mine.length - 1]!.reply.id
}

export const issueUpdate = (updates: readonly IssueUpdate[], item: VibestAttention): IssueUpdate | null =>
  updates.find((u) => u.environmentId === item.environmentId && u.issueId === item.issueId) ?? null
