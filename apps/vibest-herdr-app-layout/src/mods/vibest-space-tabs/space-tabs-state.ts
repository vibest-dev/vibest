import type { PaneInfo, SpaceInfo } from "herdr"

import { withControlNames } from "../../shared/control-name.ts"
import { isProjectSpace } from "../../shared/project-space.ts"
import { threadTitle } from "../../shared/thread-title.ts"

export interface SpaceTab {
  readonly key: string
  readonly tabId: string
  readonly title: string
  readonly controlName: string
  readonly status: string | null
  readonly active: boolean
}

export interface SpaceTabsState {
  readonly spaceId: string | null
  readonly tabs: readonly SpaceTab[]
}

export const spaceTabsState = (spaces: readonly SpaceInfo[], panes: readonly PaneInfo[]): SpaceTabsState => {
  const space = spaces.find((s) => s.active && !isProjectSpace(s.id))

  if (!space) return { spaceId: null, tabs: [] }

  const tabs = space.tabs.map((tab) => ({
    key: `space-tab:${tab.id}`,
    tabId: tab.id,
    title: threadTitle(
      tab,
      panes.filter((p) => p.tab === tab.id),
    ),
    status: tab.status,
    active: tab.active,
  }))

  return {
    spaceId: space.id,
    tabs: withControlNames(
      tabs,
      (tab) => tab.key,
      (tab) => tab.title,
    ),
  }
}
