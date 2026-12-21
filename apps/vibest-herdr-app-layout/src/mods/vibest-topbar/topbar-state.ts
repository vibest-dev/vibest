import type { ProjectGroup } from "@vibest/state/project-groups"
import {
  environmentDown,
  environmentPlace,
  sameSession,
  type SessionRef,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"
import type { SpaceInfo } from "herdr"

import { sessionName, withControlNames } from "../../shared/control-name.ts"
import { type HarnessVisual, harnessVisual, harnessTitle } from "../../shared/harness-visual.ts"
import { findNode, type LayoutNode, panelMode, RIGHT_PANEL, RIGHT_STACK } from "../../shared/layout-tree.ts"
import {
  entryTabKey,
  sessionTabKey,
  isClosableEntry,
  projectTabList,
  type ProjectTabsState,
  type SessionTabEntry,
} from "../../shared/project-tabs.ts"

export interface ShownConversation {
  readonly projectKey: string
  readonly spaceId: string
  readonly session: SessionRef
}

export const projectAfterLastTab = (
  shown: ShownConversation | null,
  groups: readonly ProjectGroup[],
  spaces: readonly Pick<SpaceInfo, "active" | "id">[],
): ProjectGroup | null => {
  if (shown === null) return null
  const space = spaces.find((s) => s.id === shown.spaceId)

  if (space && !space.active) return null
  const group = groups.find((g) => g.key === shown.projectKey)

  if (!group || group.tops.some((s) => !sameSession(s.session, shown.session))) return null

  return group.tops.length === 0 || !space ? group : null
}

export interface TopbarSessionTab extends SessionRef {
  readonly kind: "session"
  readonly key: string
  readonly projectKey: string
  readonly label: string | null
  readonly title: string
  readonly harness: HarnessVisual | null
  readonly status: string
  readonly active: boolean
  readonly closable: boolean
  readonly down: string | null
  readonly entry: SessionTabEntry
}

export interface TopbarStartTab {
  readonly kind: "start"
  readonly key: string
  readonly projectKey: string
  readonly title: string
}

export type TopbarTab = (TopbarSessionTab | TopbarStartTab) & { readonly controlName: string }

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

  const shownPanel =
    panelMode(root) === "chat" ? "chat" : panel && !panel.hidden ? (findNode(panel, RIGHT_STACK)?.active ?? null) : null

  const sidebarHidden = Boolean(findNode(root, "sidebar")?.hidden)

  if (input.activeProjectKey !== null) {
    const projectKey = input.activeProjectKey
    const list = projectTabList(input.projectTabs, projectKey)
    const liveByKey = new Map(input.sessions.map((s) => [sessionTabKey(s.session), s]))
    const tabs: (TopbarSessionTab | TopbarStartTab)[] = []

    for (const entry of list.entries) {
      const key = entryTabKey(entry)
      const active = input.start === null && list.activeKey === key

      const live = liveByKey.get(key)

      if (live ? live.parent !== null : !entry.topLevel) continue

      const down = live ? null : environmentDown(input.state, entry.environmentId)

      tabs.push({
        kind: "session",
        key,
        projectKey,
        environmentId: entry.environmentId,
        label: environmentPlace(input.state, entry.environmentId).label,
        sessionId: entry.sessionId,
        title: live?.session.title || entry.title || entry.sessionId,
        harness: live ? harnessVisual(live.session.harness, []) : null,
        status: live?.status ?? "idle",
        active,
        closable: down !== null || isClosableEntry(entry),
        down,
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
      tabs: withControlNames(tabs, (tab) =>
        tab.kind === "session" ? harnessTitle(sessionName(tab, tab.label), tab.harness) : tab.title,
      ),
      canAdd: input.hasActiveGroup,
      shownPanel,
      sidebarHidden,
    }
  }

  return { activeProjectKey: null, tabs: [], canAdd: false, shownPanel, sidebarHidden }
}
