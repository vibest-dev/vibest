import { isProjectSpace, isProjectTab } from "./project-space.ts"
import { threadTitle, type TitledPane, type TitledTab } from "./thread-title.ts"
import { type Activity, isAgentStatus, loudest } from "./vibest-model.ts"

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

export interface ProjectTerminal {
  readonly tabId: string
  readonly space: { readonly id: string; readonly machine: string | null }
  readonly terminal: string
  readonly title: string
  readonly status: Activity
  readonly active: boolean
}

export const projectTerminals = (
  spaces: readonly (OpenSpace & { readonly machine: string | null })[],
  panes: readonly (TitledPane & { readonly tab: string })[],
  sessionTerminals: ReadonlySet<string>,
): ProjectTerminal[] =>
  spaces
    .filter((space) => isProjectSpace(space.id))
    .flatMap((space) =>
      space.tabs.flatMap((tab): ProjectTerminal[] => {
        const tabPanes = panes.filter((pane) => pane.tab === tab.id)
        const held = tabPanes.flatMap((pane) => (pane.terminal === null ? [] : [pane.terminal]))

        if (isProjectTab(tab.id) || held[0] === undefined || held.some((t) => sessionTerminals.has(t))) return []

        return [
          {
            tabId: tab.id,
            space: { id: space.id, machine: space.machine },
            terminal: held[0],
            title: threadTitle(tab, tabPanes),
            status: loudest(tab.status !== null && isAgentStatus(tab.status) ? [tab.status] : []),
            active: space.active && tab.active,
          },
        ]
      }),
    )
