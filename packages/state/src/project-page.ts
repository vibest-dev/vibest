import { mainSession, type ProjectGroup } from "./project-groups.ts"
import { type EnvironmentPlace, sameSession, type SessionRef, type VibestSession } from "./vibest-model.ts"

export interface StartPlace extends EnvironmentPlace {
  readonly projectId: string
  readonly directory: string
}

export interface StartIssue {
  readonly issueId: string
  readonly projectId: string
  readonly environmentId: string
}

export interface StartTask {
  readonly name: string
  readonly words: string
  readonly issue?: StartIssue
}

export interface StartRequest {
  readonly key: string
  readonly label: string
  readonly fresh: boolean
  readonly places: readonly StartPlace[]
  readonly environmentId: string
  readonly launched: SessionRef | null
  readonly awaited?: SessionRef
  readonly attempt?: number
  readonly task?: StartTask
  readonly originTab: string | null
}

export interface SessionOrStart {
  readonly session: VibestSession | null
  readonly environmentId: string
  readonly fresh: boolean
}

export const awaitedTop = (group: ProjectGroup, start: StartRequest | null): VibestSession | null => {
  if (start?.key !== group.key || start.fresh) return null

  const { awaited } = start

  return (awaited && group.tops.find((s) => sameSession(s.session, awaited))) ?? null
}

export const followedTop = (group: ProjectGroup, start: StartRequest | null): VibestSession | null => {
  if (start?.key !== group.key) return null

  const { launched, fresh } = start

  if (launched !== null) return group.tops.find((s) => sameSession(s.session, launched)) ?? null

  return fresh ? null : (awaitedTop(group, start) ?? mainSession(group.tops))
}

interface CloseActions {
  setStart(request: null): void
  restore(group: ProjectGroup): void
  overview(group: ProjectGroup): void
}

export const closeStartPage = (
  groups: readonly ProjectGroup[],
  start: StartRequest | null,
  actions: CloseActions,
): void => {
  const group = groups.find((g) => g.key === start?.key)

  if (!group) return

  if (group.tops.length > 0) return actions.restore(group)

  actions.setStart(null)
  actions.overview(group)
}

export interface ShownConversation {
  readonly projectKey: string
  readonly spaceId: string
  readonly tabId: string
  readonly session: SessionRef
}

export interface OpenSpace {
  readonly id: string
  readonly active: boolean
  readonly tabs: readonly { readonly id: string }[]
}

export const projectAfterLastTab = (
  shown: ShownConversation | null,
  groups: readonly ProjectGroup[],
  spaces: readonly OpenSpace[],
): ProjectGroup | null => {
  if (shown === null) return null
  const space = spaces.find((s) => s.id === shown.spaceId)

  if (space && !space.active) return null
  const group = groups.find((g) => g.key === shown.projectKey)

  if (!group) return null

  if (group.tops.some((s) => sameSession(s.session, shown.session)))
    return space?.tabs.some((t) => t.id === shown.tabId) ? null : group

  return group.tops.length === 0 ? group : null
}
