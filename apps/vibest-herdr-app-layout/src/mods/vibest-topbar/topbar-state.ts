import { entryTabKey, projectTabList, type ProjectTabsState } from "@vibest/state/project-tabs"
import { environmentPlace, sameSession, type VibestSession, type VibestState } from "@vibest/state/vibest-model"

import { sessionName } from "../../shared/control-name.ts"
import { type HarnessVisual, harnessVisual, harnessTitle } from "../../shared/harness-visual.ts"
import { findNode, type LayoutNode, panelMode, RIGHT_PANEL, RIGHT_STACK } from "../../shared/layout-tree.ts"

export interface TopbarTitle {
  readonly text: string
  readonly controlName: string
  readonly harness: HarnessVisual | null
  readonly closable: boolean
}

export interface TopbarState {
  readonly title: TopbarTitle | null
  readonly shownPanel: string | null
  readonly sidebarHidden: boolean
}

export interface TopbarStateInput {
  readonly layout: LayoutNode | null | undefined
  readonly page: "start" | "home" | "conversation"
  readonly projectTabs: ProjectTabsState
  readonly activeProjectKey: string | null
  readonly focused: VibestSession | null
  readonly terminal: string | null
  readonly state: VibestState
}

const NEW_SESSION = "New session"
const SHELL: HarnessVisual = { icon: "icons/shell.svg", tint: true, label: "Terminal" }

const topbarTitle = (input: TopbarStateInput): TopbarTitle | null => {
  if (input.activeProjectKey === null || input.page === "home") return null

  if (input.page === "start") return { text: NEW_SESSION, controlName: NEW_SESSION, harness: null, closable: true }

  if (input.focused === null && input.terminal !== null)
    return { text: input.terminal, controlName: input.terminal, harness: SHELL, closable: false }

  const list = projectTabList(input.projectTabs, input.activeProjectKey)
  const entry = list.entries.find((item) => entryTabKey(item) === list.activeKey)
  const shown = input.focused?.session ?? entry

  if (!shown) return null

  const live = input.focused ?? input.state.sessions.find((s) => sameSession(s.session, shown))
  const harness = live ? harnessVisual(live.session.harness, []) : null
  const text = live?.session.title || shown.title || shown.sessionId
  const { label } = environmentPlace(input.state, shown.environmentId)

  const { environmentId, sessionId } = shown
  const name = sessionName({ environmentId, sessionId, title: text }, label)

  return { text, controlName: harnessTitle(name, harness), harness, closable: false }
}

export const topbarState = (input: TopbarStateInput): TopbarState => {
  const root = input.layout ?? undefined
  const panel = findNode(root, RIGHT_PANEL)

  const shownPanel =
    panelMode(root) === "chat" ? "chat" : panel && !panel.hidden ? (findNode(panel, RIGHT_STACK)?.active ?? null) : null

  return {
    title: topbarTitle(input),
    shownPanel,
    sidebarHidden: Boolean(findNode(root, "sidebar")?.hidden),
  }
}
