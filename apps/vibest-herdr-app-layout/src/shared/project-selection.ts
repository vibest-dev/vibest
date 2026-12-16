import { checking, panes, shared } from "herdr"

import { resolveSelection, type Selected } from "./focus-target.ts"
import {
  activeProjectMember,
  mainSession,
  projectGroups,
  type ProjectGroup,
  type ProjectMember,
} from "./project-groups.ts"
import { activeFocus, focusedVibestSession } from "./project-tabs-store.ts"
import type { EnvironmentPlace, SessionRef, VibestState } from "./vibest-model.ts"
import { SharedVibestState } from "./vibest-source.ts"
import { SIGNAL } from "./view-state-slots.ts"

export interface StartPlace extends EnvironmentPlace {
  readonly projectId: string
  readonly directory: string
}

export interface StartRequest {
  readonly key: string
  readonly label: string
  readonly fresh: boolean
  readonly places: readonly StartPlace[]
  readonly environmentId: string
  readonly launched: SessionRef | null
  readonly attempt?: number
  readonly originSpace?: string | null
}

export const startRequest = (): StartRequest | null => {
  const value = shared(SIGNAL.starting)

  if (!value) return null

  const request: StartRequest = JSON.parse(String(value))

  return request
}

export const selected = (groups: readonly ProjectGroup[]): Selected | null => {
  const start = startRequest()

  if (start) {
    const group = groups.find((g) => g.key === start.key)

    return group ? { group, top: null } : null
  }

  const f = activeFocus()
  const tab = f?.tab

  const drawn = new Set([
    ...panes().flatMap((p) => (p.tab === tab && p.terminal ? [p.terminal] : [])),
    ...(f?.pane ? [f.terminal, f.shown] : []).filter((t): t is string => Boolean(t)),
  ])

  return resolveSelection(groups, drawn)
}

const feed = new SharedVibestState()

export const memberKeyOf = (member: ProjectMember): string =>
  `${member.environmentId}:${member.project.project.projectId}`

export const panelProject = (state: VibestState = feed.state) => {
  const groups = projectGroups(state)
  const first = groups[0]
  const chosen = selected(groups) ?? (first ? { group: first, top: mainSession(first.tops) } : null)

  const fallback =
    startRequest()?.environmentId ??
    (checking() ? null : focusedVibestSession(groups, state.sessions, panes())?.session.session.environmentId)

  const member = activeProjectMember(chosen?.group, chosen?.top ?? null, fallback)

  return { chosen, member, key: member ? memberKeyOf(member) : "", groups, sessions: state.sessions }
}
