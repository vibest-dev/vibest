import { activeProjectMember, type ProjectGroup, type ProjectMember } from "@vibest/state/project-groups"
import type { StartPlace, StartRequest } from "@vibest/state/project-page"
import { isProjectTab, placeOfSpace } from "@vibest/state/project-space"
import type { VibestState } from "@vibest/state/vibest-model"
import { checking, panes, shared, spaces } from "herdr"

import { lastSelection, resolveSelection, type Selected } from "./focus-target.ts"
import { projectGroups } from "./hc-tabs.ts"
import { findNode, MAIN, PROJECT_HOME } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { activeFocus, focusedVibestSession, heldSession, mainPage, readProjectTabs } from "./project-tabs-store.ts"
import { SharedVibestState } from "./vibest-source.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

export const startRequest = (): StartRequest | null => {
  const page = mainPage()

  return page && "places" in page ? page : null
}

export const projectHomeKey = (): string | null =>
  findNode(liveLayout(), MAIN)?.active === PROJECT_HOME ? (viewState.recentProjects.get()[0] ?? null) : null

export const projectPageKey = (): string | null => mainPage()?.key ?? projectHomeKey()

export const startPlace = (request: StartRequest): StartPlace | undefined =>
  request.places.find((p) => p.environmentId === request.environmentId)

export const startPlaces = (group: ProjectGroup): StartPlace[] =>
  group.members.map(({ project, ...place }) => ({
    ...place,
    projectId: project.project.projectId,
    directory: project.project.directory,
  }))

export const pagePlace = (groups: () => readonly ProjectGroup[]): StartPlace | undefined => {
  const start = startRequest()

  if (start) return startPlace(start)

  const key = projectHomeKey()
  const group = key === null ? undefined : groups().find((g) => g.key === key)

  if (!group) return undefined

  const places = startPlaces(group)

  return places.find((p) => p.environmentId === shared(SIGNAL.homeEnvironment)) ?? places[0]
}

export const selected = (groups: readonly ProjectGroup[]): Selected | null => {
  const key = projectPageKey()

  if (key !== null) {
    const group = groups.find((g) => g.key === key)

    return group ? { group, top: heldSession(groups)?.session ?? null } : null
  }

  const f = activeFocus()
  const tab = f?.tab

  const drawn = new Set([
    ...panes().flatMap((p) => (p.tab === tab && p.terminal ? [p.terminal] : [])),
    ...(f?.pane ? [f.terminal, f.shown] : []).filter((t): t is string => Boolean(t)),
  ])

  const space = spaces().find((s) => s.active)
  const place = space === undefined || isProjectTab(tab) ? null : placeOfSpace(groups, space)

  return resolveSelection(groups, drawn) ?? (place && { ...place, top: null })
}

const feed = new SharedVibestState()

export const memberKeyOf = (member: ProjectMember): string =>
  `${member.environmentId}:${member.project.project.projectId}`

export const panelProject = (state: VibestState = feed.state) => {
  const groups = projectGroups(state)
  const chosen = selected(groups) ?? lastSelection(groups, viewState.recentProjects.get(), readProjectTabs())

  const fallback =
    pagePlace(() => groups)?.environmentId ??
    (checking() ? null : focusedVibestSession(groups, state.sessions, panes())?.session.session.environmentId)

  const member = chosen?.member ?? activeProjectMember(chosen?.group, chosen?.top ?? null, fallback)

  return { chosen, member, key: member ? memberKeyOf(member) : "", groups, sessions: state.sessions }
}
