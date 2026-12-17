import { sameFile, type PanelFile } from "./file-view.ts"

export type InspectorTab = "overview" | "agents" | "issues" | "notes" | "library"

export type PanelTab = InspectorTab | "files" | "changes" | "prs"

export const PINNED_TAB: PanelTab = "overview"

export const ALL_TABS: readonly PanelTab[] = [
  "overview",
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
  agents: "Agents",
  issues: "Issues",
  notes: "Notes",
  library: "Library",
  files: "Files",
  changes: "Changes",
  prs: "PRs",
} as const satisfies Record<PanelTab, string>

export const PANEL_ICONS = {
  overview: "monitor",
  agents: "layers",
  issues: "circle-check",
  notes: "file-text",
  library: "files",
  files: "folder",
  changes: "git-compare",
  prs: "mods/vibest-agents/pull-request.svg",
} as const satisfies Record<PanelTab, string>

const DEFAULT_OPEN: readonly PanelTab[] = ["overview", "agents", "issues"]

export const pinnedFirst = (open: readonly PanelTab[]): readonly PanelTab[] => [
  PINNED_TAB,
  ...open.filter((tab) => tab !== PINNED_TAB),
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

const MIN_TAB_WIDTH = 88
const MAX_TAB_WIDTH = 192

export const panelTabSize = (room: number) => ({
  min: Math.min(room, MIN_TAB_WIDTH),
  max: Math.min(room, MAX_TAB_WIDTH),
  compact: room < MIN_TAB_WIDTH,
  previewMark: room >= 144,
})

export const panelTabControls = (badge: number, hovered: boolean) => ({
  close: hovered,
  badge: hovered ? 0 : badge,
})

export const PANEL_TAB_GAP = 4

export const panelTabStrip = (
  room: number,
  widths: readonly number[],
  offset: number,
  reveal: number | null,
  pointer: number | null,
) => {
  const total = widths.reduce((sum, width) => sum + width + PANEL_TAB_GAP, -PANEL_TAB_GAP)
  const overflow = Math.max(0, total - room)
  let left = Math.max(0, Math.min(offset, overflow))

  if (reveal !== null) {
    const start = widths.slice(0, reveal).reduce((sum, width) => sum + width + PANEL_TAB_GAP, 0)

    left = Math.min(start, Math.max(left, start + widths[reveal] - room))
  }

  let hovered = -1

  if (pointer !== null && pointer >= 0 && pointer < room) {
    let x = pointer + left

    for (const [index, width] of widths.entries()) {
      if (x < width) {
        hovered = index
        break
      }

      x -= width + PANEL_TAB_GAP

      if (x < 0) break
    }
  }

  return { left, fadeLeft: left > 1, fadeRight: left < overflow - 1, hovered }
}

export const tabClosable = (tab: PanelTab, open: readonly PanelTab[]): boolean => open.length > 1 && tab !== PINNED_TAB
