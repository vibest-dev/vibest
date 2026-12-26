import type { HeldConversation, StartRequest } from "@vibest/state/project-page"

import { PROJECT_HOME } from "./layout-tree.ts"

export type MainChild = "terminals" | "start" | typeof PROJECT_HOME

interface PageTarget {
  readonly key: string
  readonly start: StartRequest | null
  readonly child: MainChild
}

export class ProjectPage {
  private originTab: string | null | undefined

  sync(tab: string | null, page: StartRequest | HeldConversation | null, homeKey: string | null): PageTarget | null {
    if (page) this.originTab = page.originTab
    else if (homeKey === null || this.originTab === undefined) this.originTab = tab

    if (this.originTab !== tab) return null

    if (page) return { key: page.key, start: "places" in page ? page : null, child: "start" }

    if (homeKey !== null) return { key: homeKey, start: null, child: PROJECT_HOME }

    return null
  }
}
