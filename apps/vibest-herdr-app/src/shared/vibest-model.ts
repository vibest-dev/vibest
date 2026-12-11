import type { Issue } from "@vibest/schema/issue"
import type { MachineKind, MachineStatus } from "@vibest/schema/machine"
import type { Project } from "@vibest/schema/project"
import type { AgentStatus, HarnessStatus } from "@vibest/schema/session"

import type { TurnReply } from "./turn-replies.ts"

export const LOCAL = "local"

export const NOT_CONNECTED = "Not connected to vibest"

export const MODS_OUTDATED = "The vibest mods need updating to match vibest"

export const REFUSED = "vibest refused the connection"

const CANNOT_WATCH: ReadonlySet<string> = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED])

export const cannotWatch = (note: string): boolean => CANNOT_WATCH.has(note)

export const refusalNote = (tag: string): string => (tag === "ProtocolRejected" ? MODS_OUTDATED : REFUSED)

export type Activity = Exclude<AgentStatus, "unknown">

export interface VibestProject {
  readonly id: string
  readonly machine: string
  readonly directory: string
  readonly repositories: readonly Project.Repository[]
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
  readonly harnesses: readonly VibestHarness[]
}

export interface SessionReply {
  readonly sessionId: string
  readonly reply: TurnReply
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
  readonly issues: readonly Issue.Info[]
  readonly replies: readonly SessionReply[]
}

const RANK = { blocked: 4, working: 3, done: 2, idle: 1, unknown: 0 } as const satisfies Record<AgentStatus, number>

export const loudest = (statuses: readonly AgentStatus[]): Activity =>
  statuses.reduce<Activity>(
    (best, status) => (status !== "unknown" && RANK[status] > RANK[best] ? status : best),
    "idle",
  )

export const isBusy = (status: AgentStatus): boolean => status === "working" || status === "blocked"
