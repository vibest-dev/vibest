import { sameFile, type PanelFile } from "./file-view.ts"

export type InspectorTab = "overview" | "agents" | "issues" | "notes" | "library"

export type PanelTab = InspectorTab | "files" | "changes"

export const PINNED_TAB: PanelTab = "overview"

export const ALL_TABS: readonly PanelTab[] = ["overview", "agents", "issues", "notes", "library", "files", "changes"]

export const PANEL_LABELS = {
  overview: "Overview",
  agents: "Agents",
  issues: "Issues",
  notes: "Notes",
  library: "Library",
  files: "Files",
  changes: "Changes",
} as const satisfies Record<PanelTab, string>

export const PANEL_ICONS = {
  overview: "monitor",
  agents: "layers",
  issues: "circle-check",
  notes: "file-text",
  library: "files",
  files: "folder",
  changes: "git-compare",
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

const FILE_TAB_WIDTH = 232
const MIN_FILE_WIDTH = 200
const MIN_TAB_WIDTH = 90

export const panelTabWindow = (room: number, count: number, files: number, selected: number, gap: number) => {
  const lastIndex = count + files - 1
  const available = room - gap * lastIndex

  if (available >= count * MIN_TAB_WIDTH + files * MIN_FILE_WIDTH) {
    const tabWidth = Math.min(160, Math.max(MIN_TAB_WIDTH, (available - files * FILE_TAB_WIDTH) / count))
    const fileWidth = files ? Math.min(FILE_TAB_WIDTH, (available - count * tabWidth) / files) : FILE_TAB_WIDTH
    const width = Math.min(room, count * tabWidth + files * fileWidth + gap * lastIndex)

    return { first: 0, last: lastIndex, left: 0, width, tabWidth, fileWidth }
  }

  const tabWidth = 112
  const fileWidth = Math.min(FILE_TAB_WIDTH, Math.max(MIN_FILE_WIDTH, room - tabWidth - gap))
  const widthAt = (index: number) => (index < count ? tabWidth : fileWidth)
  let first = selected
  let last = selected
  let width = widthAt(selected)

  while (last < lastIndex && width + gap + widthAt(last + 1) <= room) {
    last++
    width += gap + widthAt(last)
  }

  while (first > 0 && width + gap + widthAt(first - 1) <= room) {
    first--
    width += gap + widthAt(first)
  }

  const left = Math.min(first, count) * (tabWidth + gap) + Math.max(0, first - count) * (fileWidth + gap)

  return { first, last, left, width, tabWidth, fileWidth }
}

export const panelTabControls = (width: number, badge: number, selected: boolean, hovered: boolean) => {
  const compact = width < (badge > 0 ? 124 : 112)
  const close = hovered || (selected && !compact)

  return {
    close,
    badge: compact && close ? 0 : badge,
    left: compact ? 4 : 8,
    right: compact && close ? 0 : 4,
    gap: compact ? 2 : 4,
  }
}

export const tabClosable = (tab: PanelTab, open: readonly PanelTab[]): boolean => open.length > 1 && tab !== PINNED_TAB
