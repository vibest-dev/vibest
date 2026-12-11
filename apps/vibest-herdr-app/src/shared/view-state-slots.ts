import type { MachineKind } from "@vibest/schema/machine"

import type { PanelFile } from "./panel-file.ts"
import { type InspectorTab, type PanelTab, parseOpenTabs } from "./panel-tab-list.ts"
import type { MarkChoice } from "./project-mark.ts"
import { parseProjectTabs, type ProjectTabsState, serializeProjectTabs } from "./project-tabs.ts"

export type Stored = string | readonly string[] | null

export interface Slot<T> {
  readonly key: string
  readonly parse: (stored: Stored) => T
  readonly serialize: (value: T) => Stored
}

export type IssuesView = "board" | "list"

export type MachineKinds = Readonly<Record<string, MachineKind>>

export type ProjectMarks = Readonly<Record<string, MarkChoice>>

const text = (stored: Stored): string => String(stored ?? "")

const json = <T>(stored: Stored, empty: T): T => {
  const raw = text(stored)

  if (raw === "") return empty

  const value: T = JSON.parse(raw)

  return value
}

const jsonSlot = <T>(key: string, empty: T): Slot<T> => ({
  key,
  parse: (stored) => json(stored, empty),
  serialize: (value) => JSON.stringify(value),
})

const listSlot = (key: string): Slot<readonly string[]> => ({
  key,
  parse: (stored) => (Array.isArray(stored) ? stored.map(String) : []),
  serialize: (value) => value,
})

export const rememberedPlaces = (places: readonly string[], key: string, keep: number): readonly string[] =>
  places[0] === key ? places : [key, ...places.filter((item) => item !== key)].slice(0, keep)

export const switchChoice = (
  key: string,
  projectKeys: readonly string[],
  spaceIds: readonly string[],
): "project" | "space" | null => {
  if (projectKeys.includes(key)) return "project"

  if (spaceIds.includes(key)) return "space"

  return null
}

const noKinds: MachineKinds = {}
const noMarks: ProjectMarks = {}
const noFiles: readonly PanelFile[] = []
const noFile: PanelFile | null = null

const inspectorTabOf = (stored: Stored): InspectorTab => {
  const tab = text(stored)

  return tab === "agents" || tab === "issues" || tab === "notes" ? tab : "overview"
}

export const VIEW = {
  projectTabs: {
    key: "vibest.project-tabs",
    parse: (stored) => parseProjectTabs(text(stored)),
    serialize: serializeProjectTabs,
  } satisfies Slot<ProjectTabsState>,
  panelTabs: {
    key: "vibest.panel-tabs",
    parse: (stored) => parseOpenTabs(text(stored)),
    serialize: (value) => JSON.stringify(value),
  } satisfies Slot<readonly PanelTab[]>,
  panelFiles: jsonSlot("vibest.panel-files", noFiles),
  inspectorTab: {
    key: "vibest.inspector-tab",
    parse: inspectorTabOf,
    serialize: (value) => value,
  } satisfies Slot<InspectorTab>,
  shownFile: {
    key: "vibest.shown-file",
    parse: (stored) => json(stored, noFile),
    serialize: (value) => (value ? JSON.stringify(value) : null),
  } satisfies Slot<PanelFile | null>,
  issuesView: {
    key: "vibest.issues-view",
    parse: (stored) => (text(stored) === "list" ? "list" : "board"),
    serialize: (value) => value,
  } satisfies Slot<IssuesView>,
  filesTreeOpen: {
    key: "vibest.files-tree-open",
    parse: (stored) => text(stored) !== "0",
    serialize: (value) => (value ? "1" : "0"),
  } satisfies Slot<boolean>,
  projectMarks: jsonSlot("vibest.project-marks", noMarks),
  machineKinds: jsonSlot("vibest.machine-kinds", noKinds),
  machineIcons: jsonSlot("vibest.machine-icons", noKinds),
  foldedMachines: {
    key: "machines.folded",
    parse: (stored) => {
      try {
        return json<readonly string[]>(stored, []).map(String)
      } catch {
        return []
      }
    },
    serialize: (value) => JSON.stringify(value),
  } satisfies Slot<readonly string[]>,
  recentProjects: listSlot("vibest.recent"),
  recentPlaces: listSlot("vibest.recent-places"),
  feedSessions: listSlot("vibest.feed-sessions"),
} as const

export const CACHE = {
  newMenuAgents: "vibest.new-menu.agents",
} as const

export const SIGNAL = {
  projectTabsSync: "vibest.project-tabs-sync",
  pendingLaunch: "vibest.pending-launch",
  newAction: "vibest.new-action",
  starting: "vibest.starting",
  stoppedShown: "vibest.stopped-shown",
  panelFocus: "vibest.panel-focus",
  panelClosedAt: "vibest.panel-close-at",
  inspectorBadges: "vibest.inspector-badges",
  contextAction: "vibest.context-action",
  filesAction: "vibest.files-action",
  quoteAction: "vibest.quote-action",
  watchLease: "vibest.watch-lease",
  projectArchiveAction: "vibest.project-archive-action",
  projectSwitch: "vibest.project-switch",
  switcherOpen: "vibest.switcher-open",
  switcherSteps: "vibest.switcher-steps",
} as const

export interface Adoption {
  readonly stored: Stored
  readonly adopt: boolean
}

export const isUnset = (stored: Stored): boolean => stored === null || stored === undefined || stored === ""

export const storedOrLegacy = (stored: Stored, legacy: string | null): Adoption =>
  isUnset(stored) && legacy !== null && legacy !== "" ? { stored: legacy, adopt: true } : { stored, adopt: false }
