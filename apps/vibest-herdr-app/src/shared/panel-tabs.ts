import { run, setShared, shared } from "herdr"

import { openFiles, type PanelFile, sameFile, setOpenFiles, setShownFile, shownFile } from "./file-view.ts"
import { findNode, RIGHT_PANEL, RIGHT_STACK } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { closeTab, type InspectorTab, type PanelTab } from "./panel-tab-list.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

export type { InspectorTab, PanelTab } from "./panel-tab-list.ts"

export interface PanelBadges {
  readonly agents: number
  readonly issues: number
  readonly attention: number
}

const BADGES = SIGNAL.inspectorBadges

export const inspectorTab = (): InspectorTab => viewState.inspectorTab.get()

export const shownPanelTab = (stackChild: string | undefined): PanelTab =>
  stackChild === "files" || stackChild === "changes" ? stackChild : inspectorTab()

export const openPanelTabs = (): readonly PanelTab[] => viewState.panelTabs.get()

export const setOpenPanelTabs = (open: readonly PanelTab[]): void => {
  viewState.panelTabs.set(open)
}

export const showPanelTab = (tab: PanelTab): void => {
  const open = openPanelTabs()

  if (!open.includes(tab)) setOpenPanelTabs([...open, tab])

  if (tab === "files") setShownFile(null)

  if (tab === "files" || tab === "changes") return run("layout.select", { stack: RIGHT_STACK, child: tab })

  viewState.inspectorTab.set(tab)
  run("layout.select", { stack: RIGHT_STACK, child: "agents" })
}

export const FILE_CHILD = "files"

export const panelShows = (child: string): boolean => {
  const root = liveLayout()

  return findNode(root, RIGHT_PANEL)?.hidden !== true && findNode(root, RIGHT_STACK)?.active === child
}

export const showPanelFile = (file: PanelFile): void => {
  const open = openFiles()

  if (!open.some((f) => sameFile(f, file))) setOpenFiles([...open, file])

  setShownFile(file)
  run("layout.select", { stack: RIGHT_STACK, child: FILE_CHILD })
}

export const replaceFilesTab = (file: PanelFile): void => {
  const rest = openPanelTabs().filter((tab) => tab !== "files")

  if (rest.length > 0) setOpenPanelTabs(rest)

  showPanelFile(file)
}

export const closePanelFile = (file: PanelFile, showing: boolean): void => {
  const open = openFiles()
  const at = open.findIndex((f) => sameFile(f, file))
  const rest = open.filter((f) => !sameFile(f, file))

  setOpenFiles(rest)

  if (!showing) return

  const next = rest[Math.min(Math.max(at, 0), rest.length - 1)]

  if (next) return showPanelFile(next)

  setShownFile(null)
  showPanelTab("files")
}

export const closeActivePanelTab = (): boolean => {
  const root = liveLayout()
  const panel = findNode(root, RIGHT_PANEL)

  if (!panel || panel.hidden === true) return false

  const child = findNode(root, RIGHT_STACK)?.active
  const file = shownFile()

  if (child === FILE_CHILD && file !== null) {
    closePanelFile(file, true)

    return true
  }

  const open = openPanelTabs()

  if (open.length > 1) {
    const shown = shownPanelTab(child)
    const { open: rest, next } = closeTab(open, shown)

    setOpenPanelTabs(rest)

    if (next !== null) showPanelTab(next)
  }

  return true
}

interface BadgeStore {
  readonly byProject?: Readonly<Record<string, PanelBadges>>
}

const noBadges: PanelBadges = { agents: 0, issues: 0, attention: 0 }

const readBadgeMap = (): Readonly<Record<string, PanelBadges>> => {
  const raw = String(shared(BADGES) ?? "")

  if (raw === "") return {}

  const parsed: BadgeStore = JSON.parse(raw)

  return parsed.byProject ?? {}
}

export const panelBadges = (projectKey: string | null): PanelBadges => {
  if (projectKey === null) return noBadges

  return readBadgeMap()[projectKey] ?? noBadges
}

export const publishBadges = (projectKey: string, badges: PanelBadges): void => {
  const map = readBadgeMap()
  const prev = map[projectKey]

  if (prev && prev.agents === badges.agents && prev.issues === badges.issues && prev.attention === badges.attention) {
    return
  }

  const next: BadgeStore = { byProject: { ...map, [projectKey]: badges } }

  setShared(BADGES, JSON.stringify(next))
}
