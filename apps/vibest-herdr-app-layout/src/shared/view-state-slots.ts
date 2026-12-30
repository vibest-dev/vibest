import { normalizePanels, type Panels } from "@vibest/state/panel-state"
import type { ProjectMarks } from "@vibest/state/project-mark"
import { parseProjectTabs, type ProjectTabsState, serializeProjectTabs } from "@vibest/state/project-tabs"
import type { MachineKinds } from "@vibest/state/watch-state"

import type { HubCounts, HubData, HubView } from "./hub-data.ts"
import type { VibestUpdateStatus } from "./vibest-update.ts"

export type Stored = string | readonly string[] | null

export interface Slot<T> {
  readonly key: string
  readonly parse: (stored: Stored) => T
  readonly serialize: (value: T) => Stored
}

export type { ProjectMarks }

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
const noCounts: HubCounts = { attention: 0, automation: 0, projects: {} }
const noAttention: HubData["attention"] = []

export const VIEW = {
  projectTabs: {
    key: "vibest.environment.project-tabs",
    parse: (stored) => parseProjectTabs(text(stored)),
    serialize: serializeProjectTabs,
  } satisfies Slot<ProjectTabsState>,
  panels: {
    key: "vibest.environment.panels",
    parse: (stored) => normalizePanels(json<Panels>(stored, {})),
    serialize: (value) => JSON.stringify(value),
  } satisfies Slot<Panels>,
  projectMarks: jsonSlot("vibest.project-marks", noMarks),
  machineKinds: jsonSlot("vibest.environment.machine-kinds", noKinds),
  machineIcons: jsonSlot("vibest.machine-icons", noKinds),
  hubCounts: {
    key: "vibest.hub-counts",
    parse: (stored) => ({ ...noCounts, ...json<Partial<HubCounts>>(stored, noCounts) }),
    serialize: (value) => JSON.stringify(value),
  } satisfies Slot<HubCounts>,
  attention: jsonSlot("vibest.attention", noAttention),
  hub: jsonSlot<Pick<HubView, "automations" | "revision"> | null>("vibest.hub", null),
  vibestdVersion: {
    key: "vibest.vibestd-version",
    parse: text,
    serialize: (value) => value,
  } satisfies Slot<string>,
  vibestUpdate: jsonSlot<VibestUpdateStatus | null>("vibest.update.state", null),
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
  foldedProjects: listSlot("vibest.folded-projects"),
  recentProjects: listSlot("vibest.recent"),
  recentPlaces: listSlot("vibest.recent-places"),
} as const

export const CACHE = {
  newMenuAgents: "vibest.environment.new-menu.agents",
} as const

export const SIGNAL = {
  projectTabsSync: "vibest.environment.project-tabs-sync",
  pendingLaunch: "vibest.environment.pending-launch",
  starting: "vibest.environment.starting",
  panelFocus: "vibest.panel-focus",
  panelClosedAt: "vibest.panel-close-at",
  panelShownAt: "vibest.panel-shown-at",
  contextAction: "vibest.environment.context-action",
  openMenu: "vibest.open-menu",
  filesAction: "vibest.files-action",
  stopPending: "vibest.stop-pending",
  archivePending: "vibest.archive-pending",
  switcherSteps: "vibest.switcher-steps",
  hubPage: "vibest.hub-page",
  hubItem: "vibest.hub-item",
  panelIssue: "vibest.environment.panel-issue",
  changesTarget: "vibest.environment.changes-target",
  homeEnvironment: "vibest.environment.home-environment",
  startAsked: "vibest.environment.start-asked",
  shownTab: "vibest.environment.shown-tab",
  addedProject: "vibest.environment.added-project",
  refreshProjects: "vibest.environment.refresh-projects",
  renameSession: "vibest.rename-session",
} as const
