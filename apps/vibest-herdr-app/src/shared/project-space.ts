import type { PaneInfo, SpaceInfo } from "herdr"

export const PROJECT_SPACE = "vibest-projects"
export const TAB_PREFIX = "vibest-"

export const local = (id: string): string => id.split("/").at(-1) ?? id

export const isProjectSpace = (id: string): boolean => local(id) === PROJECT_SPACE

export const isProjectTab = (tab: string | null | undefined): boolean => local(tab ?? "").startsWith(TAB_PREFIX)

export const isVibestOnlySpace = (
  space: Pick<SpaceInfo, "id" | "tabs">,
  allPanes: readonly Pick<PaneInfo, "tab" | "terminal">[],
  sessionTerminals: ReadonlySet<string>,
): boolean => {
  if (isProjectSpace(space.id)) return true

  const tabIds = new Set(space.tabs.map((tab) => tab.id))
  let found = false

  for (const pane of allPanes) {
    if (!tabIds.has(pane.tab) || pane.terminal === null) continue

    found = true

    if (!sessionTerminals.has(pane.terminal)) return false
  }

  return found
}
