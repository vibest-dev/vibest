import { PROJECT_HOME } from "./layout-tree.ts"
import type { ProjectGroup } from "./project-groups.ts"
import type { EnvironmentPlace, SessionRef } from "./vibest-model.ts"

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
  readonly originSpace?: string | null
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
    if (start || homeKey === null || this.originTab === undefined) this.originTab = tab

    if (start) return { key: start.key, start, child: "start" }

    if (homeKey !== null && this.originTab === tab) return { key: homeKey, start: null, child: PROJECT_HOME }

    return null
  }
}
