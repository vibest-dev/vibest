import { githubPull } from "@vibest/state/github-pull"
import type { PanelFile } from "@vibest/state/panel-file"
import {
  closeItem,
  isInspectorTab,
  keepOnly,
  openItem,
  type PanelItem,
  type PanelState,
  patchPanel,
  projectPanel,
} from "@vibest/state/panel-state"
import type { PanelTab } from "@vibest/state/panel-tabs"
import { run, setShared, shared, window } from "herdr"

import {
  findNode,
  type PanelMode,
  panelMode,
  panelVisibility,
  RIGHT_PANEL,
  RIGHT_STACK,
  toggledPanelMode,
  WORKSPACE,
} from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { keepsPanelFocus } from "./panel-focus-state.ts"
import { clearPanelFocus } from "./panel-focus.ts"
import { panelProject } from "./project-selection.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

export const readPanel = (key = panelProject().key): PanelState => projectPanel(viewState.panels.get(), key)

export const panelShownAt = (): number => Number(shared(SIGNAL.panelShownAt) ?? 0)

export const updatePanel = (patch: Partial<PanelState>, key = panelProject().key): void => {
  viewState.panels.setIfChanged(patchPanel(viewState.panels.get(), key, patch))
}

export const FILE_CHILD = "files"

export const panelOpen = (child: string): boolean => {
  const root = liveLayout()

  return (
    findNode(root, WORKSPACE)?.active === "project-view" &&
    findNode(root, RIGHT_PANEL)?.hidden !== true &&
    findNode(root, RIGHT_STACK)?.active === child
  )
}

export const panelShows = (child: string): boolean => Boolean(window()?.visible) && panelOpen(child)

export const setPanelMode = (mode: PanelMode): void => {
  if (!keepsPanelFocus(mode)) clearPanelFocus()

  const root = liveLayout()

  for (const [id, visible] of Object.entries(panelVisibility(mode))) {
    if (Boolean(findNode(root, id)?.hidden) === visible) run(visible ? "layout.show" : "layout.hide", { id })
  }
}

export const togglePanel = (): void => setPanelMode(toggledPanelMode(panelMode(liveLayout())))

const showItem = (item: PanelItem, keep = false, key?: string): void => {
  if (isInspectorTab(item)) setShared(SIGNAL.panelShownAt, String(Date.now()))
  updatePanel(openItem(readPanel(key), item, keep), key)

  if (panelMode(liveLayout()) === "chat") setPanelMode("panel")
}

export const showPanelTab = (tab: PanelTab): void => showItem(tab)
export const showPanelFile = (file: PanelFile, keep = false): void => showItem(file, keep)

export const showPanelIssue = (issueId: string, key?: string): void => {
  setShared(SIGNAL.panelIssue, issueId)
  showItem("issues", false, key)

  if (findNode(liveLayout(), RIGHT_PANEL)?.hidden) setPanelMode("split")
}

export const takePanelIssue = (): string | null => {
  const issueId = shared(SIGNAL.panelIssue)

  if (!issueId) return null

  setShared(SIGNAL.panelIssue, null)

  return String(issueId)
}

export const showPanelPull = (url: string, on: PanelFile["on"]): void => {
  const ref = githubPull(url)

  if (ref) showPanelFile({ path: url, on, pull: { number: Number(ref.number), state: "open" } })
}

export const closePanelItem = (item: PanelItem): void => updatePanel(closeItem(readPanel(), item))
export const closeOtherPanelItems = (item: PanelItem): void => updatePanel(keepOnly(readPanel(), item))

export const closeActivePanelTab = (): boolean => {
  const panel = findNode(liveLayout(), RIGHT_PANEL)

  if (!panel || panel.hidden) return false
  closePanelItem(readPanel().active)

  return true
}
