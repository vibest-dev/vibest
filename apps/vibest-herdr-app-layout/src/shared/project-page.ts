import type { ProjectGroup } from "@vibest/state/project-groups"
import {
  afterHold,
  type HeldConversation,
  type OpenSpace,
  projectAfterLastTab,
  type ShownConversation,
  type StartRequest,
} from "@vibest/state/project-page"
import { isProjectSpace } from "@vibest/state/project-space"
import type { SessionRef } from "@vibest/state/vibest-model"

import { PROJECT_HOME } from "./layout-tree.ts"

export type MainChild = "terminals" | "start" | typeof PROJECT_HOME

export const leftProject = (
  shown: ShownConversation | null,
  groups: readonly ProjectGroup[],
  spaces: readonly OpenSpace[],
  note: string,
): ProjectGroup | null => (shown?.session === null && note !== "" ? null : projectAfterLastTab(shown, groups, spaces))

export const pageOverTab = <Page extends StartRequest | HeldConversation>(
  page: Page,
  tab: string | null,
  spaces: readonly OpenSpace[],
): Page =>
  page.originTab === tab || spaces.some((s) => s.tabs.some((t) => t.id === page.originTab))
    ? page
    : { ...page, originTab: tab }

export const shownAfter = (
  before: ShownConversation | null,
  space: OpenSpace | undefined,
  tabId: string | null,
  projectKey: string | undefined,
  session: SessionRef | null,
): ShownConversation | null => {
  if (!space || !isProjectSpace(space.id)) return null

  if (projectKey && tabId) return { projectKey, session, spaceId: space.id, tabId }

  return before?.spaceId === space.id ? before : null
}

export const afterHeld = (
  group: ProjectGroup,
  held: SessionRef,
  tabOf: (terminal: string) => string | undefined,
  activeTab: string | null,
) => {
  const session = afterHold(group, held, (terminal) => tabOf(terminal) !== undefined)

  if (session === null) return null

  if (session === "start") return "start"

  const terminal = session.address

  return terminal === null ? null : { session, terminal, here: tabOf(terminal) === activeTab }
}

interface WindowNow {
  readonly tab: string | null
  readonly spaces: readonly OpenSpace[]
  readonly page: StartRequest | HeldConversation | null
  readonly homeKey: string | null
  readonly covered: boolean
  readonly groups: readonly ProjectGroup[]
  readonly note: string
}

interface PageActions {
  setPage(page: StartRequest | HeldConversation): void
  close(): void
  hold(group: ProjectGroup, session: SessionRef): void
  start(group: ProjectGroup): void
}

export class ProjectPage {
  shown: ShownConversation | null = null
  private originTab: string | null | undefined

  follow({ tab, spaces, page, homeKey, covered, groups, note }: WindowNow, actions: PageActions): MainChild {
    const { shown } = this

    if (covered && page) return "start"

    const open = page && pageOverTab(page, tab, spaces)

    if (open && open !== page) actions.setPage(open)

    if (open) this.originTab = open.originTab
    else if (homeKey === null || this.originTab === undefined) this.originTab = tab

    if (!covered && this.originTab === tab) {
      if (open) return "start"

      if (homeKey !== null) return PROJECT_HOME
    }

    if (open) actions.close()

    const left = leftProject(shown, groups, spaces, note)

    if (!left || (covered && !shown?.session)) return "terminals"

    if (shown?.session) actions.hold(left, shown.session)
    else actions.start(left)

    return "start"
  }
}
