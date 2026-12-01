import type { PaneInfo, SpaceInfo } from "herdr"

import { findNode, type LayoutNode, RIGHT_PANEL, RIGHT_STACK } from "../../shared/layout-tree.ts"
import { isProjectSpace } from "../../shared/project-space.ts"
import {
  entryTabKey,
  type FileTabEntry,
  projectTabList,
  type ProjectTabsState,
  type SessionTabEntry,
  type TerminalTabEntry,
} from "../../shared/project-tabs.ts"
import { threadTitle } from "../../shared/thread-title.ts"
import type { VibestSession } from "../../shared/vibest-model.ts"

export interface TopbarSessionTab {
  readonly kind: "session"
  readonly key: string
  readonly projectKey: string
  readonly machine: string
  readonly sessionId: string
  readonly title: string
  readonly status: string
  readonly active: boolean
  readonly closable: boolean
  readonly entry: SessionTabEntry
}

export interface TopbarTerminalTab {
  readonly kind: "terminal"
  readonly key: string
  readonly projectKey: string
  readonly machine: string
  readonly terminal: string
  readonly tabId: string
  readonly title: string
  readonly status: string | null
  readonly active: boolean
  readonly entry: TerminalTabEntry
}

export interface TopbarFileTab {
  readonly kind: "file"
  readonly key: string
  readonly projectKey: string
  readonly machine: string
  readonly title: string
  readonly active: boolean
  readonly entry: FileTabEntry
}

export interface TopbarSpaceTab {
  readonly kind: "space-tab"
  readonly key: string
  readonly tabId: string
  readonly spaceId: string
  readonly title: string
  readonly status: string | null
  readonly active: boolean
}

export interface TopbarStartTab {
  readonly kind: "start"
  readonly key: string
  readonly projectKey: string
  readonly title: string
}

export type TopbarTab = TopbarSessionTab | TopbarTerminalTab | TopbarFileTab | TopbarSpaceTab | TopbarStartTab

export interface TopbarState {
  readonly mode: "project" | "space"
  readonly activeProjectKey: string | null
  readonly activeSpaceId: string | null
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
  readonly inVibest: boolean
  readonly spaces: readonly SpaceInfo[]
  readonly panes: readonly PaneInfo[]
  readonly sessions: readonly VibestSession[]
  readonly start: StartTabTarget | null
}

const looksLikePath = (s: string): boolean => /^[~/]|^[A-Za-z]:\\/.test(s) || s.includes("@")

const paneTitle = (pane: PaneInfo | undefined, fallback: string): string => {
  if (!pane) return fallback || "Terminal"

  if (pane.name) return pane.name

  const raw = (pane.title ?? "").trim()

  if (raw && raw !== pane.terminal && !looksLikePath(raw) && raw.toLowerCase() !== pane.program?.key) return raw

  return pane.program?.name || fallback || "Terminal"
}

export const topbarState = (input: TopbarStateInput): TopbarState => {
  const root = input.layout ?? undefined
  const panel = findNode(root, RIGHT_PANEL)
  const shownPanel = panel && !panel.hidden ? (findNode(panel, RIGHT_STACK)?.active ?? null) : null
  const sidebarHidden = Boolean(findNode(root, "sidebar")?.hidden)

  if (input.activeProjectKey !== null) {
    const projectKey = input.activeProjectKey
    const list = projectTabList(input.projectTabs, projectKey)
    const liveByKey = new Map(input.sessions.map((s) => [`session:${s.machine}:${s.id}`, s]))
    const paneByTerminal = new Map(input.panes.flatMap((p) => (p.terminal ? [[p.terminal, p] as const] : [])))
    const tabs: TopbarTab[] = []

    for (const entry of list.entries) {
      const key = entryTabKey(entry)
      const active = input.start === null && list.activeKey === key

      if (entry.kind === "file") {
        tabs.push({ kind: "file", key, projectKey, machine: entry.machine, title: entry.title, active, entry })

        continue
      }

      if (entry.kind === "session") {
        const live = liveByKey.get(key)

        if (live ? live.parentId !== null : !entry.topLevel) continue

        tabs.push({
          kind: "session",
          key,
          projectKey,
          machine: entry.machine,
          sessionId: entry.sessionId,
          title: live?.name || entry.title || entry.sessionId,
          status: live?.status ?? "idle",
          active,
          closable: false,
          entry,
        })
      } else {
        const pane = paneByTerminal.get(entry.terminal)

        tabs.push({
          kind: "terminal",
          key,
          projectKey,
          machine: entry.machine,
          terminal: entry.terminal,
          tabId: pane?.tab ?? entry.tabId,
          title: paneTitle(pane, entry.title),
          status: pane?.status ?? null,
          active,
          entry,
        })
      }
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
      mode: "project",
      activeProjectKey: projectKey,
      activeSpaceId: null,
      tabs,
      canAdd: input.hasActiveGroup,
      shownPanel,
      sidebarHidden,
    }
  }

  if (input.inVibest) {
    return {
      mode: "project",
      activeProjectKey: null,
      activeSpaceId: null,
      tabs: [],
      canAdd: false,
      shownPanel,
      sidebarHidden,
    }
  }

  const activeSpace = input.spaces.find((s) => s.active && !isProjectSpace(s.id))

  const tabs: TopbarSpaceTab[] = activeSpace
    ? activeSpace.tabs.map((tab) => ({
        kind: "space-tab",
        key: `space-tab:${tab.id}`,
        tabId: tab.id,
        spaceId: activeSpace.id,
        title: threadTitle(
          tab,
          input.panes.filter((p) => p.tab === tab.id),
        ),
        status: tab.status,
        active: tab.active,
      }))
    : []

  return {
    mode: "space",
    activeProjectKey: null,
    activeSpaceId: activeSpace?.id ?? null,
    tabs,
    canAdd: activeSpace !== undefined,
    shownPanel,
    sidebarHidden,
  }
}
