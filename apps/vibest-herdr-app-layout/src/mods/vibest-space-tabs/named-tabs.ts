import { type SpaceTab, spaceTabsState } from "@vibest/state/space-tabs"

import { withControlNames } from "../../shared/control-name.ts"

export type NamedTab = SpaceTab & { readonly controlName: string }

export interface NamedTabs {
  readonly spaceId: string | null
  readonly tabs: readonly NamedTab[]
}

export const namedTabs = (...shown: Parameters<typeof spaceTabsState>): NamedTabs => {
  const { spaceId, tabs } = spaceTabsState(...shown)

  return { spaceId, tabs: withControlNames(tabs, (tab) => tab.title) }
}
