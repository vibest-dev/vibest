import type { VibestAttention } from "./project-focus.ts"
import { mainSession, type ProjectGroup } from "./project-groups.ts"
import type { SessionOrStart } from "./project-page.ts"
import { type IssueUpdate, sameSession, type SessionRef, type SessionReply } from "./vibest-model.ts"

export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()

interface Placed {
  readonly environmentId: string
  readonly projectId: string
}

export interface ProjectSection<T extends Placed> {
  readonly key: string
  readonly group: ProjectGroup | null
  readonly items: readonly T[]
}

export type AttentionGroup = ProjectSection<VibestAttention>

const placeKey = (environmentId: string, projectId: string): string => `${environmentId}:${projectId}`

export const projectFinder = (groups: readonly ProjectGroup[]) => {
  const groupOf = new Map(
    groups.flatMap((g) => g.members.map((m) => [placeKey(m.environmentId, m.project.project.projectId), g] as const)),
  )

  return (item: Placed): ProjectGroup | null => groupOf.get(placeKey(item.environmentId, item.projectId)) ?? null
}

export const groupByProject = <T extends Placed>(
  items: readonly T[],
  groups: readonly ProjectGroup[],
): ProjectSection<T>[] => {
  const projectOf = projectFinder(groups)

  const byKey = new Map<string, { group: ProjectGroup | null; items: T[] }>()

  for (const item of items) {
    const group = projectOf(item)
    const key = group?.key ?? placeKey(item.environmentId, item.projectId)
    const found = byKey.get(key)

    if (found) found.items.push(item)
    else byKey.set(key, { group, items: [item] })
  }

  return [...byKey].map(([key, value]) => ({ key, ...value }))
}

export const attentionTarget = (
  group: ProjectGroup,
  item: Placed & { readonly sessionId: string | null },
): SessionOrStart => {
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

export const chosenAttention = (keys: readonly string[], selected: string | null): string | null =>
  selected !== null && keys.includes(selected) ? selected : (keys[0] ?? null)

export const lastReplyId = (replies: readonly SessionReply[], ref: SessionRef): string | null => {
  const mine = replies.filter((r) => sameSession(r, ref))

  return mine.length === 0 ? null : mine[mine.length - 1]!.reply.id
}

export const issueUpdate = (updates: readonly IssueUpdate[], item: VibestAttention): IssueUpdate | null =>
  updates.find((u) => u.environmentId === item.environmentId && u.issueId === item.issueId) ?? null
