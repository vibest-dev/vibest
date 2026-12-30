import { githubPull } from "@vibest/state/github-pull"
import { issueFile, type ListTab, type PanelFile } from "@vibest/state/panel-file"
import {
  clickTab,
  closeEvidence,
  closeItem,
  isInspectorTab,
  isKeptTab,
  keepOnly,
  listBack,
  openEvidence,
  openItem,
  type PanelItem,
  type PanelState,
  patchPanel,
  projectPanel,
  replacePanel,
  returnToOverview,
  selectItem,
  showsItem,
  toggleList,
} from "@vibest/state/panel-state"
import type { PanelTab } from "@vibest/state/panel-tabs"
import { hasRepositories, type ProjectMember } from "@vibest/state/project-groups"
import { run, setShared, shared, window } from "herdr"

import { type ChangesSignal, type ChangesTarget } from "./changes-target.ts"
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
import { memberKeyOf, panelProject } from "./project-selection.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

const hasRepository = (key: string, member?: ProjectMember | null): boolean =>
  hasRepositories(
    member ??
      panelProject()
        .groups.flatMap((group) => group.members)
        .find((each) => memberKeyOf(each) === key) ??
      null,
  )

export const readPanel = (key = panelProject().key, member?: ProjectMember | null): PanelState =>
  projectPanel(viewState.panels.get(), key, () => hasRepository(key, member))

export const panelShownAt = (): number => Number(shared(SIGNAL.panelShownAt) ?? 0)

export const setPanel = (next: PanelState, key = panelProject().key): void => {
  viewState.panels.setIfChanged(replacePanel(viewState.panels.get(), key, next))
}

export const updatePanel = (patch: Partial<PanelState>, key = panelProject().key): void => {
  viewState.panels.setIfChanged(patchPanel(viewState.panels.get(), key, patch, () => hasRepository(key)))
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
  setPanel(openItem(readPanel(key), item, keep), key)

  if (panelMode(liveLayout()) === "chat") setPanelMode("panel")
}

export const showPanelTab = (tab: PanelTab): void => showItem(tab)

export const clickPanelTab = (tab: PanelTab, visible = true): void => {
  if (isInspectorTab(tab)) setShared(SIGNAL.panelShownAt, String(Date.now()))
  setPanel(clickTab(readPanel(), tab, visible))

  if (panelMode(liveLayout()) === "chat") setPanelMode("panel")
}

export const listBackPanel = (tab: ListTab, key?: string): void => setPanel(listBack(readPanel(key), tab), key)

export const toggleListPanel = (tab: ListTab, key?: string): void => setPanel(toggleList(readPanel(key), tab), key)

export const showPanelFile = (file: PanelFile, keep = false, key?: string): void => showItem(file, keep, key)

export const selectPanelFile = (file: PanelFile, key?: string): void => {
  setPanel(selectItem(readPanel(key), file), key)

  if (panelMode(liveLayout()) === "chat") setPanelMode("panel")
}

export type { ChangesSignal, ChangesTarget }

export const showPanelChanges = (target?: ChangesTarget): void => {
  setShared(SIGNAL.changesTarget, target ? JSON.stringify(target) : "clear")
  showItem("changes")

  if (findNode(liveLayout(), RIGHT_PANEL)?.hidden) setPanelMode("split")
}

export const takeChangesTarget = (): ChangesSignal => {
  const raw = shared(SIGNAL.changesTarget)

  if (!raw) return null

  setShared(SIGNAL.changesTarget, null)

  if (raw === "clear") return "clear"

  try {
    const target: ChangesTarget = JSON.parse(String(raw))

    return target
  } catch {
    return null
  }
}

export const openPanelIssue = (
  environmentId: string,
  issue: { readonly issueId: string; readonly number: number },
  keep = false,
  key?: string,
): void => {
  showItem(issueFile(environmentId, issue), keep, key)

  if (findNode(liveLayout(), RIGHT_PANEL)?.hidden) setPanelMode("split")
}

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

export const showPanelPull = (
  url: string,
  on: PanelFile["on"],
  target?: { readonly environmentId?: string; readonly projectId?: string },
): void => {
  const ref = githubPull(url)

  if (ref) {
    showPanelFile({
      path: url,
      on,
      pull: {
        number: Number(ref.number),
        state: "open",
        ...(target?.environmentId !== undefined && { environmentId: target.environmentId }),
        ...(target?.projectId !== undefined && { projectId: target.projectId }),
      },
    })
  }
}

export const openEvidencePanelItem = (item: PanelItem, key?: string): void => {
  if (isInspectorTab(item)) setShared(SIGNAL.panelShownAt, String(Date.now()))
  setPanel(openEvidence(readPanel(key), item), key)

  if (panelMode(liveLayout()) === "chat") setPanelMode("panel")
}

export const isKeptPanelItem = (item: PanelItem, key?: string): boolean => isKeptTab(readPanel(key), item)

export const showsPanelItem = (item: PanelItem, key?: string): boolean => showsItem(readPanel(key), item)

export const closeEvidencePanelItem = (item: PanelItem, key?: string): void =>
  setPanel(closeEvidence(readPanel(key), item), key)

export const returnToOverviewPanelItem = (item: PanelItem, key?: string): void =>
  setPanel(returnToOverview(readPanel(key), item), key)

export const closePanelItem = (item: PanelItem): void => setPanel(closeItem(readPanel(), item))
export const closeOtherPanelItems = (item: PanelItem): void => setPanel(keepOnly(readPanel(), item))

export const closeActivePanelTab = (): boolean => {
  const panel = findNode(liveLayout(), RIGHT_PANEL)

  if (!panel || panel.hidden) return false
  closePanelItem(readPanel().active)

  return true
}
