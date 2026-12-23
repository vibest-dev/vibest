import type { StartRequest } from "@vibest/state/project-page"

import { PROJECT_HOME } from "./layout-tree.ts"

export type MainChild = "terminals" | "start" | typeof PROJECT_HOME

interface PageTarget {
  readonly key: string
  readonly start: StartRequest | null
  readonly child: MainChild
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
