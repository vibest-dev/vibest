import { isProjectSpace } from "./project-space.ts"
import { threadTitle, type TitledPane, type TitledTab } from "./thread-title.ts"

export interface SpaceTab {
  readonly key: string
  readonly tabId: string
  readonly title: string
  readonly status: string | null
  readonly active: boolean
}

export interface OpenSpace {
  readonly id: string
  readonly active: boolean
  readonly tabs: readonly (TitledTab & Pick<SpaceTab, "status" | "active"> & { readonly id: string })[]
}

export interface SpaceTabsState {
  readonly spaceId: string | null
  readonly tabs: readonly SpaceTab[]
}

export const spaceTabsState = (
  spaces: readonly OpenSpace[],
  panes: readonly (TitledPane & { readonly tab: string })[],
): SpaceTabsState => {
  const space = spaces.find((s) => s.active && !isProjectSpace(s.id))

  if (!space) return { spaceId: null, tabs: [] }

  return {
    spaceId: space.id,
    tabs: space.tabs.map((tab) => ({
      key: `space-tab:${tab.id}`,
      tabId: tab.id,
      title: threadTitle(
        tab,
        panes.filter((p) => p.tab === tab.id),
      ),
      status: tab.status,
      active: tab.active,
    })),
  }
}
