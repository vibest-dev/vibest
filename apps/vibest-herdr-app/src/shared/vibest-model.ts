import type { Issue } from "@vibest/schema/issue"
import type { Machine, MachineKind } from "@vibest/schema/machine"
import type { Project } from "@vibest/schema/project"
import type { AgentStatus, HarnessStatus, Session } from "@vibest/schema/session"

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
  readonly project: typeof Project.Info.Encoded
  readonly machine: string
  readonly changedAt: number
}

export interface VibestSession {
  readonly session: typeof Session.Info.Encoded
  readonly machine: string
  readonly parent: string | null
  readonly address: string | null
  readonly status: AgentStatus
  readonly finishedTurns: number | null
  readonly branch: string
}

export type VibestMachine = typeof Machine.Info.Encoded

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
  readonly issues: readonly (typeof Issue.Info.Encoded)[]
  readonly replies: readonly SessionReply[]
}

const RANK = { blocked: 4, working: 3, unseen_turn: 2, idle: 1, unknown: 0 } as const satisfies Record<
  AgentStatus,
  number
>

export const loudest = (statuses: readonly AgentStatus[]): Activity =>
  statuses.reduce<Activity>(
    (best, status) => (status !== "unknown" && RANK[status] > RANK[best] ? status : best),
    "idle",
  )

export const STATUS_TONE = {
  idle: "idle",
  working: "working",
  blocked: "blocked",
  unseen_turn: "done",
  unknown: "unknown",
} as const satisfies Record<AgentStatus, "idle" | "working" | "blocked" | "done" | "unknown">

export const BUSY = {
  idle: false,
  working: true,
  blocked: true,
  unseen_turn: false,
  unknown: false,
} as const satisfies Record<AgentStatus, boolean>

export const SHOWS_MARK = {
  idle: false,
  working: true,
  blocked: true,
  unseen_turn: true,
  unknown: false,
} as const satisfies Record<AgentStatus, boolean>

export const AWAITS_SEEN = {
  idle: false,
  working: false,
  blocked: false,
  unseen_turn: true,
  unknown: false,
} as const satisfies Record<AgentStatus, boolean>

export const isAgentStatus = (status: string): status is AgentStatus => status in STATUS_TONE

export const isBusy = (status: AgentStatus): boolean => BUSY[status]
