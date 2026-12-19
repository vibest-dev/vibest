import type { ProjectGroup } from "@vibest/view-model/project-groups"
import type { EnvironmentPlace, SessionRef } from "@vibest/view-model/vibest-model"

import { PROJECT_HOME } from "./layout-tree.ts"

export interface StartPlace extends EnvironmentPlace {
  readonly projectId: string
  readonly directory: string
}

export interface StartRequest {
  readonly key: string
  readonly label: string
  readonly fresh: boolean
  readonly places: readonly StartPlace[]
  readonly environmentId: string
  readonly launched: SessionRef | null
  readonly attempt?: number
  readonly originTab: string | null
}

export type MainChild = "terminals" | "start" | typeof PROJECT_HOME

interface PageTarget {
  readonly key: string
  readonly start: StartRequest | null
  readonly child: MainChild
}

interface CloseActions {
  setStart(request: null): void
  restore(group: ProjectGroup): void
  overview(group: ProjectGroup): void
}

export const closeStartPage = (
  groups: readonly ProjectGroup[],
  start: StartRequest | null,
  actions: CloseActions,
): void => {
  const group = groups.find((g) => g.key === start?.key)

  if (!group) return

  if (group.tops.length > 0) return actions.restore(group)

  actions.setStart(null)
  actions.overview(group)
}

export class ProjectPage {
  private originTab: string | null | undefined

  sync(tab: string | null, start: StartRequest | null, homeKey: string | null): PageTarget | null {
    if (start) this.originTab = start.originTab
    else if (homeKey === null || this.originTab === undefined) this.originTab = tab

    if (this.originTab !== tab) return null

    if (start) return { key: start.key, start, child: "start" }

    if (homeKey !== null) return { key: homeKey, start: null, child: PROJECT_HOME }

    return null
  }
}
