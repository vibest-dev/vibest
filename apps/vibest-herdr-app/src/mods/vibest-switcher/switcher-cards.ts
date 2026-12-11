import type { ProjectGroup } from "../../shared/project-groups.ts"
import type { SessionReply } from "../../shared/vibest-model.ts"

export interface SwitcherCard {
  readonly key: string
  readonly label: string
  readonly working: number
  readonly blocked: number
  readonly idle: number
  readonly latest: string | null
  readonly reply: string | null
}

const REPLY_LINES = 3

export const switchOrder = (groups: readonly ProjectGroup[], recent: readonly string[]): ProjectGroup[] => {
  const byKey = new Map(groups.map((g) => [g.key, g]))

  const used = recent.flatMap((key): ProjectGroup[] => {
    const group = byKey.get(key)

    return group ? [group] : []
  })

  return [...new Set([...used, ...groups])]
}

export const firstPick = (count: number, onProject: boolean, back: boolean): number => {
  if (count < 2) return 0

  if (back) return count - 1

  return onProject ? 1 : 0
}

export const stepPick = (pick: number, count: number, by: number): number =>
  count === 0 ? 0 : (((pick + by) % count) + count) % count

const firstLines = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .slice(0, REPLY_LINES)
    .join("\n")

const lastReply = (group: ProjectGroup, replies: readonly SessionReply[]): string | null => {
  const ids = new Set(group.sessions.map((s) => s.id))

  const newest = replies
    .filter((r) => ids.has(r.sessionId))
    .reduce<SessionReply | null>((best, r) => (best === null || r.reply.created > best.reply.created ? r : best), null)

  return newest === null ? null : firstLines(newest.reply.reply)
}

const count = (group: ProjectGroup, statuses: readonly string[]): number =>
  group.sessions.filter((s) => statuses.includes(s.status)).length

export const switcherCard = (group: ProjectGroup, replies: readonly SessionReply[]): SwitcherCard => ({
  key: group.key,
  label: group.label,
  working: count(group, ["working"]),
  blocked: count(group, ["blocked"]),
  idle: count(group, ["idle", "done"]),
  latest: group.sessions[0]?.name ?? null,
  reply: lastReply(group, replies),
})

export const switcherCards = (
  groups: readonly ProjectGroup[],
  recent: readonly string[],
  replies: readonly SessionReply[],
): SwitcherCard[] => switchOrder(groups, recent).map((g) => switcherCard(g, replies))

export const releaseAction = (
  control: boolean,
  windowActive: boolean,
  seenActive: boolean,
  leftWindow: boolean,
): "commit" | "dismiss" | "hold" => {
  if (leftWindow || (seenActive && !windowActive)) return "dismiss"

  if (windowActive && !control) return "commit"

  return "hold"
}
