import { type PanelFile, sameFile } from "./panel-file.ts"

export type InspectorTab = "overview" | "agents" | "issues" | "notes" | "library"

export type PanelTab = InspectorTab | "attention" | "files" | "changes" | "prs"

export const PINNED_TAB: PanelTab = "overview"

export const isPinnedTab = (tab: PanelTab): boolean => tab === PINNED_TAB || tab === "attention"

export const ALL_TABS: readonly PanelTab[] = [
  "overview",
  "attention",
  "agents",
  "issues",
  "notes",
  "library",
  "files",
  "changes",
  "prs",
]

export const PANEL_LABELS = {
  overview: "Overview",
  attention: "Attention",
  agents: "Agents",
  issues: "Issues",
  notes: "Notes",
  library: "Library",
  files: "Files",
  changes: "Changes",
  prs: "PRs",
} as const satisfies Record<PanelTab, string>

const DEFAULT_OPEN: readonly PanelTab[] = ["overview", "agents", "issues"]

export const pinnedFirst = (open: readonly PanelTab[]): readonly PanelTab[] => [
  PINNED_TAB,
  ...open.filter((tab) => !isPinnedTab(tab)),
]

export const openTabs = (saved: readonly string[]): readonly PanelTab[] => {
  const open = saved.flatMap((name, at) => ALL_TABS.filter((tab) => tab === name && saved.indexOf(name) === at))

  return open.length > 0 ? pinnedFirst(open) : DEFAULT_OPEN
}

export const moveTab = (open: readonly PanelTab[], tab: PanelTab, onto: PanelTab): readonly PanelTab[] => {
  const to = open.indexOf(onto)

  if (to < 0 || tab === onto || !open.includes(tab) || tab === PINNED_TAB || onto === PINNED_TAB) return open

  const rest = open.filter((other) => other !== tab)

  return [...rest.slice(0, to), tab, ...rest.slice(to)]
}

export interface Closed {
  readonly open: readonly PanelTab[]
  readonly next: PanelTab | null
}

export const closeTab = (open: readonly PanelTab[], tab: PanelTab): Closed => {
  const at = open.indexOf(tab)

  if (at < 0 || open.length < 2 || tab === PINNED_TAB) return { open, next: null }

  const rest = open.filter((other) => other !== tab)

  return { open: rest, next: rest[Math.min(at, rest.length - 1)] ?? null }
}

export interface ActivePanelTab {
  readonly index: number
  readonly key: string | null
}

export const activePanelTab = (
  open: readonly PanelTab[],
  files: readonly PanelFile[],
  shown: PanelTab | null,
  file: PanelFile | null,
): ActivePanelTab => {
  if (file !== null) {
    const fileIndex = files.findIndex((candidate) => sameFile(candidate, file))

    return fileIndex >= 0
      ? { index: open.length + fileIndex, key: `file:${file.on ?? ""}:${file.path}` }
      : { index: -1, key: null }
  }

  if (shown === null) return { index: -1, key: null }

  const tabIndex = open.indexOf(shown)

  return tabIndex >= 0 ? { index: tabIndex, key: `tab:${shown}` } : { index: -1, key: null }
}

export const panelTabControls = (badge: number, hovered: boolean) => ({
  close: hovered,
  badge: hovered ? 0 : badge,
})

export const PANEL_TAB_GAP = 4

export const tabClosable = (tab: PanelTab, open: readonly PanelTab[]): boolean => open.length > 1 && tab !== PINNED_TAB
