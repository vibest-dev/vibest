import type { PanelFile } from "./panel-file.ts"

export type InspectorTab = "overview" | "agents" | "issues" | "notes"

export type PanelTab = InspectorTab | "files" | "changes"

export const PINNED_TAB: PanelTab = "overview"

export const ALL_TABS: readonly PanelTab[] = ["overview", "agents", "issues", "notes", "files", "changes"]

export const PANEL_LABELS = {
  overview: "Overview",
  agents: "Agents",
  issues: "Issues",
  notes: "Notes",
  files: "Files",
  changes: "Changes",
} as const satisfies Record<PanelTab, string>

export const PANEL_ICONS = {
  overview: "monitor",
  agents: "layers",
  issues: "circle-check",
  notes: "file-text",
  files: "folder",
  changes: "git-compare",
} as const satisfies Record<PanelTab, string>

const DEFAULT_OPEN: readonly PanelTab[] = ["overview", "agents", "issues", "changes"]

const pinnedFirst = (open: readonly PanelTab[]): readonly PanelTab[] => [
  PINNED_TAB,
  ...open.filter((tab) => tab !== PINNED_TAB),
]

export const parseOpenTabs = (raw: string): readonly PanelTab[] => {
  if (raw === "") return DEFAULT_OPEN

  const saved: readonly string[] = JSON.parse(raw)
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
    const fileIndex = files.findIndex((candidate) => candidate.path === file.path && candidate.on === file.on)

    return fileIndex >= 0
      ? { index: open.length + fileIndex, key: `file:${file.on ?? ""}:${file.path}` }
      : { index: -1, key: null }
  }

  if (shown === null) return { index: -1, key: null }

  const tabIndex = open.indexOf(shown)

  return tabIndex >= 0 ? { index: tabIndex, key: `tab:${shown}` } : { index: -1, key: null }
}

const APPROX_CHAR_WIDTH = 8
const TAB_FRAME_WIDTH = 34

export const FILE_TAB_MAX = 160

export const tabWidth = (label: string, closeSlot: number, max = Number.POSITIVE_INFINITY): number =>
  Math.min(TAB_FRAME_WIDTH + [...label].length * APPROX_CHAR_WIDTH + closeSlot, max)

export const labelsFit = (widths: readonly number[], room: number, gap: number): boolean =>
  widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(widths.length - 1, 0) <= room

export const tabClosable = (tab: PanelTab, open: readonly PanelTab[]): boolean => open.length > 1 && tab !== PINNED_TAB
