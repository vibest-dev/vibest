import type { ProjectRepository } from "@vibest/protocol/schemas"
import type { MachineKind, MachineStatus } from "@vibest/schema/machine"
import type { ProjectStatus } from "@vibest/schema/project"
import type { AgentStatus, HarnessStatus } from "@vibest/schema/session"

export const LOCAL = "local"

export const NOT_CONNECTED = "Not connected to vibest"

export const MODS_OUTDATED = "The vibest mods need updating to match vibest"

export const REFUSED = "vibest refused the connection"

const CANNOT_WATCH: ReadonlySet<string> = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED])

export const cannotWatch = (note: string): boolean => CANNOT_WATCH.has(note)

export const refusalNote = (tag: string): string => (tag === "ProtocolRejected" ? MODS_OUTDATED : REFUSED)

export type Activity = ProjectStatus

export interface VibestProject {
  readonly id: string
  readonly machine: string
  readonly directory: string
  readonly activity: Activity
  readonly repositories: readonly ProjectRepository[]
  readonly changedAt: number
}

export interface VibestSession {
  readonly id: string
  readonly projectId: string
  readonly machine: string
  readonly parentId: string | null
  readonly name: string
  readonly agent: string
  readonly harness: string
  readonly status: AgentStatus
  readonly branch: string
  readonly terminal: string | null
  readonly lastActive: number | null
  readonly finished: number | null
  readonly to: readonly string[]
}

export interface VibestMachine {
  readonly name: string
  readonly state: MachineStatus
  readonly why: string
  readonly kind: MachineKind | null
}

export const loginCommand = (name: string): string => `vibest machine login ${name}`

export type HarnessAvailability = HarnessStatus["type"]

export interface VibestHarness {
  readonly id: string
  readonly availability: HarnessAvailability
}

export interface HarnessList {
  readonly machine: string
  readonly progress: "listing" | "listed" | "failed"
  readonly harnesses: readonly VibestHarness[]
}

export interface VibestState {
  readonly projects: readonly VibestProject[]
  readonly sessions: readonly VibestSession[]
  readonly machines: readonly VibestMachine[]
  readonly machineKind: MachineKind | null
  readonly note: string
}

export interface WatchedState extends VibestState {
  readonly harnesses: readonly HarnessList[]
}

const RANK = { blocked: 4, working: 3, done: 2, idle: 1 } as const satisfies Record<Activity, number>

export const loudest = (activities: readonly Activity[]): Activity =>
  activities.reduce((best, activity) => (RANK[activity] > RANK[best] ? activity : best), "idle")

export const isBusy = (status: AgentStatus): boolean => status === "working" || status === "blocked"
