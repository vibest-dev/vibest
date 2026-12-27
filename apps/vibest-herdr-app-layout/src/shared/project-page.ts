import type { ProjectGroup } from "@vibest/state/project-groups"
import {
  afterHold,
  followedTop,
  type HeldConversation,
  type OpenSpace,
  projectAfterLastTab,
  type ShownConversation,
  type StartRequest,
} from "@vibest/state/project-page"
import { isProjectSpace } from "@vibest/state/project-space"
import { sameSession, type SessionRef, type VibestSession } from "@vibest/state/vibest-model"

import { PROJECT_HOME } from "./layout-tree.ts"

export type MainChild = "terminals" | "start" | typeof PROJECT_HOME

interface Shown extends ShownConversation {
  readonly terminal: string | null
}

const terminalNow = (shown: Shown | null, groups: readonly ProjectGroup[]) =>
  groups
    .find((g) => g.key === shown?.projectKey)
    ?.tops.find((s) => shown?.session && sameSession(s.session, shown.session))?.address

export const leftProject = (
  shown: Shown | null,
  groups: readonly ProjectGroup[],
  spaces: readonly OpenSpace[],
  tab: string | null,
  note: string,
): ProjectGroup | null => {
  if (shown?.session === null && note !== "") return null

  const terminal = terminalNow(shown, groups)

  if (shown && tab !== shown.tabId && terminal && terminal !== shown.terminal)
    return groups.find((g) => g.key === shown.projectKey) ?? null

  return projectAfterLastTab(shown, groups, spaces)
}

export const pageOverTab = (page: StartRequest, tab: string | null, spaces: readonly OpenSpace[]): StartRequest =>
  page.originTab === tab || spaces.some((s) => s.tabs.some((t) => t.id === page.originTab))
    ? page
    : { ...page, originTab: tab }

export const shownAfter = (
  before: Shown | null,
  space: OpenSpace | undefined,
  tabId: string | null,
  projectKey: string | undefined,
  front: VibestSession | null,
): Shown | null => {
  if (!space || !isProjectSpace(space.id)) return null

  if (projectKey && tabId)
    return { projectKey, session: front?.session ?? null, terminal: front?.address ?? null, spaceId: space.id, tabId }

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

export const afterStart = (group: ProjectGroup, start: StartRequest | null, hasPane: (terminal: string) => boolean) => {
  const session = followedTop(group, start)
  const terminal = session?.address

  return session && terminal && hasPane(terminal) ? { session, terminal } : null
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

interface Destination {
  readonly child: MainChild
  readonly page?: StartRequest | HeldConversation | null
  readonly start?: ProjectGroup
}

export class ProjectPage {
  shown: Shown | null = null
  private originTab: string | null | undefined

  follow({ tab, spaces, page, homeKey, covered, groups, note }: WindowNow): Destination {
    const terminal = terminalNow(this.shown, groups)

    if (this.shown?.tabId === tab && terminal) this.shown = { ...this.shown, terminal }

    const { shown } = this
    const start = page && !("session" in page) ? page : null

    if (page && (covered || !start)) {
      this.originTab = tab

      return { child: "start" }
    }

    const open = start && pageOverTab(start, tab, spaces)

    if (open) this.originTab = open.originTab
    else if (homeKey === null || this.originTab === undefined) this.originTab = tab

    if (!covered && this.originTab === tab) {
      if (open) return open === start ? { child: "start" } : { child: "start", page: open }

      if (homeKey !== null) return { child: PROJECT_HOME }
    }

    const left = leftProject(shown, groups, spaces, tab, note)

    if (left && shown?.session) {
      const { environmentId, sessionId } = shown.session

      this.shown = null

      return { child: "start", page: { key: left.key, session: { environmentId, sessionId }, since: Date.now() } }
    }

    if (left && !covered) return { child: "start", start: left }

    return open ? { child: "terminals", page: null } : { child: "terminals" }
  }
}
