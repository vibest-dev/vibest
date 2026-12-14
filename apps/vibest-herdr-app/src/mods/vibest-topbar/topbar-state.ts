import { findNode, type LayoutNode, RIGHT_PANEL, RIGHT_STACK } from "../../shared/layout-tree.ts"
import {
  entryTabKey,
  sessionTabKey,
  projectTabList,
  type ProjectTabsState,
  type SessionTabEntry,
} from "../../shared/project-tabs.ts"
import { environmentPlace, type SessionRef, type VibestSession, type VibestState } from "../../shared/vibest-model.ts"

export interface TopbarSessionTab extends SessionRef {
  readonly kind: "session"
  readonly key: string
  readonly projectKey: string
  readonly label: string | null
  readonly title: string
  readonly status: string
  readonly running: boolean
  readonly active: boolean
  readonly closable: boolean
  readonly entry: SessionTabEntry
}

export interface TopbarStartTab {
  readonly kind: "start"
  readonly key: string
  readonly projectKey: string
  readonly title: string
}

export type TopbarTab = TopbarSessionTab | TopbarStartTab

export interface ActiveTopbarTab {
  readonly index: number
  readonly key: string | null
}

export const activeTopbarTab = (tabs: readonly TopbarTab[]): ActiveTopbarTab => {
  const index = tabs.findIndex((tab) => tab.kind === "start" || tab.active)

  return index >= 0 ? { index, key: tabs[index]?.key ?? null } : { index: -1, key: null }
}

export interface TopbarState {
  readonly activeProjectKey: string | null
  readonly tabs: readonly TopbarTab[]
  readonly canAdd: boolean
  readonly shownPanel: string | null
  readonly sidebarHidden: boolean
}

export interface StartTabTarget {
  readonly key: string
}

export interface TopbarStateInput {
  readonly layout: LayoutNode | null | undefined
  readonly projectTabs: ProjectTabsState
  readonly activeProjectKey: string | null
  readonly hasActiveGroup: boolean
  readonly sessions: readonly VibestSession[]
  readonly state: VibestState
  readonly start: StartTabTarget | null
}

export const topbarState = (input: TopbarStateInput): TopbarState => {
  const root = input.layout ?? undefined
  const panel = findNode(root, RIGHT_PANEL)
  const shownPanel = panel && !panel.hidden ? (findNode(panel, RIGHT_STACK)?.active ?? null) : null
  const sidebarHidden = Boolean(findNode(root, "sidebar")?.hidden)

  if (input.activeProjectKey !== null) {
    const projectKey = input.activeProjectKey
    const list = projectTabList(input.projectTabs, projectKey)
    const liveByKey = new Map(input.sessions.map((s) => [sessionTabKey(s.session), s]))
    const tabs: TopbarTab[] = []

    for (const entry of list.entries) {
      const key = entryTabKey(entry)
      const active = input.start === null && list.activeKey === key

      const live = liveByKey.get(key)

      if (live ? live.parent !== null : !entry.topLevel) continue

      tabs.push({
        kind: "session",
        key,
        projectKey,
        environmentId: entry.environmentId,
        label: environmentPlace(input.state, entry.environmentId).label,
        sessionId: entry.sessionId,
        title: live?.session.title || entry.title || entry.sessionId,
        status: live?.status ?? "idle",
        running: live ? live.address !== null : entry.running,
        active,
        closable: true,
        entry,
      })
    }

    if (input.start !== null) {
      tabs.push({
        kind: "start",
        key: "start",
        projectKey: input.start.key,
        title: "New session",
      })
    }

    return {
      activeProjectKey: projectKey,
      tabs,
      canAdd: input.hasActiveGroup,
      shownPanel,
      sidebarHidden,
    }
  }

  return { activeProjectKey: null, tabs: [], canAdd: false, shownPanel, sidebarHidden }
}
