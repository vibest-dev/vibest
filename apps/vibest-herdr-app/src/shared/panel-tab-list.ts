export type InspectorTab = "agents" | "tasks" | "notes"

export type PanelTab = InspectorTab | "files" | "changes"

export const ALL_TABS: readonly PanelTab[] = ["agents", "tasks", "notes", "files", "changes"]

export const PANEL_LABELS = {
  agents: "Agents",
  tasks: "Tasks",
  notes: "Notes",
  files: "Files",
  changes: "Changes",
} as const satisfies Record<PanelTab, string>

export const PANEL_ICONS = {
  agents: "layers",
  tasks: "circle-check",
  notes: "file-text",
  files: "folder",
  changes: "git-compare",
} as const satisfies Record<PanelTab, string>

const DEFAULT_OPEN: readonly PanelTab[] = ["agents", "changes"]

export const parseOpenTabs = (raw: string): readonly PanelTab[] => {
  if (raw === "") return DEFAULT_OPEN

  const saved: readonly string[] = JSON.parse(raw)
  const open = saved.flatMap((name, at) => ALL_TABS.filter((tab) => tab === name && saved.indexOf(name) === at))

  return open.length > 0 ? open : DEFAULT_OPEN
}

export const moveTab = (open: readonly PanelTab[], tab: PanelTab, onto: PanelTab): readonly PanelTab[] => {
  const to = open.indexOf(onto)

  if (to < 0 || tab === onto || !open.includes(tab)) return open

  const rest = open.filter((other) => other !== tab)

  return [...rest.slice(0, to), tab, ...rest.slice(to)]
}

export interface Closed {
  readonly open: readonly PanelTab[]
  readonly next: PanelTab | null
}

export const closeTab = (open: readonly PanelTab[], tab: PanelTab): Closed => {
  const at = open.indexOf(tab)

  if (at < 0 || open.length < 2) return { open, next: null }

  const rest = open.filter((other) => other !== tab)

  return { open: rest, next: rest[Math.min(at, rest.length - 1)] ?? null }
}
