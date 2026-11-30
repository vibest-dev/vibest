import type { PaneInfo, SpaceInfo, TabInfo } from "herdr"

import { findNode, type LayoutNode } from "../../shared/layout-tree.ts"
import type { ProjectGroup } from "../../shared/project-groups.ts"
import { chosenMark, type MarkChoice, type ProjectMark } from "../../shared/project-mark.ts"
import { isProjectSpace } from "../../shared/project-space.ts"
import { regularTabTitle } from "../../shared/thread-title.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"
import { entryKey, type SessionWorkingEntry, type TabWorkingEntry, type WorkingSet } from "../../shared/working-set.ts"

export const RIGHT_PANEL = "right-panel"

export interface TopbarSessionTab {
  readonly kind: "session"
  readonly key: string
  readonly machine: string
  readonly sessionId: string
  readonly title: string
  readonly projectKey: string
  readonly projectLabel: string
  readonly status: string
  readonly active: boolean
  readonly mark: ProjectMark
  readonly favicon: string | null
  readonly entry: SessionWorkingEntry
}

export interface TopbarRegularTab {
  readonly kind: "tab"
  readonly key: string
  readonly tabId: string
  readonly spaceId: string
  readonly title: string
  readonly status: string | null
  readonly active: boolean
  readonly entry: TabWorkingEntry
}

export interface TopbarStartTab {
  readonly kind: "start"
  readonly key: string
  readonly title: string
  readonly projectKey: string
  readonly projectLabel: string
  readonly mark: ProjectMark
  readonly favicon: string | null
}

export type TopbarTab = TopbarSessionTab | TopbarRegularTab | TopbarStartTab

export interface TopbarState {
  readonly tabs: readonly TopbarTab[]
  readonly shownPanel: string | null
  readonly sidebarHidden: boolean
}

export interface StartTabTarget {
  readonly key: string
  readonly label: string
}

export interface TopbarStateInput {
  readonly layout: LayoutNode | null | undefined
  readonly workingSet: WorkingSet
  readonly spaces: readonly SpaceInfo[]
  readonly panes: readonly PaneInfo[]
  readonly groups: readonly ProjectGroup[]
  readonly sessions: readonly VibestSession[]
  readonly marks: Readonly<Record<string, MarkChoice>>
  readonly favicons: Readonly<Record<string, string>>
  readonly start: StartTabTarget | null
}

const sessionLookup = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
): Map<string, { readonly session: VibestSession; readonly group: ProjectGroup | null }> => {
  const groupBySession = new Map<string, ProjectGroup>()

  for (const group of groups) {
    for (const session of group.sessions) groupBySession.set(`${session.machine}:${session.id}`, group)
  }

  const map = new Map<string, { readonly session: VibestSession; readonly group: ProjectGroup | null }>()

  for (const session of sessions) {
    const id = `${session.machine}:${session.id}`

    map.set(id, { session, group: groupBySession.get(id) ?? null })
  }

  return map
}

const tabLookup = (spaces: readonly SpaceInfo[]): Map<string, { readonly space: SpaceInfo; readonly tab: TabInfo }> => {
  const map = new Map<string, { readonly space: SpaceInfo; readonly tab: TabInfo }>()

  for (const space of spaces) {
    if (isProjectSpace(space.id)) continue

    for (const tab of space.tabs) map.set(tab.id, { space, tab })
  }

  return map
}

interface ResolvedMark {
  readonly mark: ProjectMark
  readonly favicon: string | null
}

const resolveMark = (
  projectKey: string,
  projectLabel: string,
  fallbackLabel: string,
  marks: Readonly<Record<string, MarkChoice>>,
  favicons: Readonly<Record<string, string>>,
): ResolvedMark => {
  const choice = projectKey ? marks[projectKey] : undefined
  const favicon = choice ? null : ((projectKey ? favicons[projectKey] : undefined) ?? null)

  return { mark: chosenMark(projectLabel || fallbackLabel, choice), favicon }
}

export const topbarState = (input: TopbarStateInput): TopbarState => {
  const root = input.layout ?? undefined
  const panel = findNode(root, RIGHT_PANEL)
  const liveSessions = sessionLookup(input.groups, input.sessions)
  const liveTabs = tabLookup(input.spaces)
  const tabs: TopbarTab[] = []

  for (const entry of input.workingSet.entries) {
    const key = entryKey(entry)
    const active = input.start === null && input.workingSet.activeKey === key

    if (entry.kind === "session") {
      const live = liveSessions.get(`${entry.machine}:${entry.sessionId}`)
      const title = live?.session.name || entry.title || entry.sessionId
      const projectKey = live?.group?.key ?? entry.projectKey
      const projectLabel = live?.group?.label ?? entry.projectLabel
      const { mark, favicon } = resolveMark(projectKey, projectLabel, title, input.marks, input.favicons)

      tabs.push({
        kind: "session",
        key,
        machine: entry.machine,
        sessionId: entry.sessionId,
        title,
        projectKey,
        projectLabel,
        status: live?.session.status ?? "idle",
        active,
        mark,
        favicon,
        entry,
      })
    } else {
      const live = liveTabs.get(entry.tabId)
      const tabPanes = live ? input.panes.filter((p) => p.tab === live.tab.id) : []
      const title = live ? regularTabTitle(live.space, live.tab, tabPanes) : entry.title || entry.tabId

      tabs.push({
        kind: "tab",
        key,
        tabId: entry.tabId,
        spaceId: live?.space.id ?? entry.spaceId,
        title,
        status: live?.tab.status ?? null,
        active,
        entry,
      })
    }
  }

  if (input.start !== null) {
    const { mark, favicon } = resolveMark(
      input.start.key,
      input.start.label,
      "New session",
      input.marks,
      input.favicons,
    )

    tabs.push({
      kind: "start",
      key: "start",
      title: "New session",
      projectKey: input.start.key,
      projectLabel: input.start.label,
      mark,
      favicon,
    })
  }

  return {
    tabs,
    shownPanel: panel && !panel.hidden ? (panel.active ?? null) : null,
    sidebarHidden: Boolean(findNode(root, "sidebar")?.hidden),
  }
}
