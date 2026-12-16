import { run, setShared, shared } from "herdr"

import { findNode, type PanelMode, panelMode, panelVisibility, RIGHT_PANEL, RIGHT_STACK } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import type { PanelFile } from "./panel-file.ts"
import { closeItem, keepOnly, openItem, type PanelItem, type PanelState, projectPanel } from "./panel-state.ts"
import type { PanelTab } from "./panel-tab-list.ts"
import { panelProject } from "./project-selection.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

export type { InspectorTab, PanelTab } from "./panel-tab-list.ts"

export interface PanelBadges {
  readonly agents: number
  readonly issues: number
}

const BADGES = SIGNAL.inspectorBadges

export const readPanel = (key = panelProject().key): PanelState => projectPanel(viewState.panels.get(), key)

export const updatePanel = (patch: Partial<PanelState>): void => {
  const { key } = panelProject()
  const panels = viewState.panels.get()
  viewState.panels.setIfChanged({ ...panels, [key]: { ...projectPanel(panels, key), ...patch } })
}

export const FILE_CHILD = "files"

export const panelShows = (child: string): boolean => {
  const root = liveLayout()

  return findNode(root, RIGHT_PANEL)?.hidden !== true && findNode(root, RIGHT_STACK)?.active === child
}

export const setPanelMode = (mode: PanelMode): void => {
  const root = liveLayout()

  for (const [id, visible] of Object.entries(panelVisibility(mode))) {
    if (Boolean(findNode(root, id)?.hidden) === visible) run(visible ? "layout.show" : "layout.hide", { id })
  }
}

const showItem = (item: PanelItem, keep = false): void => {
  updatePanel(openItem(readPanel(), item, keep))

  if (panelMode(liveLayout()) === "chat") setPanelMode("panel")
}

export const showPanelTab = (tab: PanelTab): void => showItem(tab)
export const showPanelFile = (file: PanelFile, keep = false): void => showItem(file, keep)
export const closePanelItem = (item: PanelItem): void => updatePanel(closeItem(readPanel(), item))
export const closeOtherPanelItems = (item: PanelItem): void => updatePanel(keepOnly(readPanel(), item))

export const closeActivePanelTab = (): boolean => {
  const panel = findNode(liveLayout(), RIGHT_PANEL)

  if (!panel || panel.hidden) return false
  closePanelItem(readPanel().active)

  return true
}

const noBadges: PanelBadges = { agents: 0, issues: 0 }

export const panelBadges = (key: string): PanelBadges => {
  const raw = String(shared(BADGES) ?? "")

  if (raw === "") return noBadges

  const current: { key: string; badges: PanelBadges } = JSON.parse(raw)

  return current.key === key ? current.badges : noBadges
}

export const publishBadges = (key: string, badges: PanelBadges): void => {
  const raw = JSON.stringify({ key, badges })

  if (raw !== String(shared(BADGES) ?? "")) setShared(BADGES, raw)
}
