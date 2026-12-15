import type { Environment, EnvironmentKind } from "@vibest/schema/environment"
import type { Issue } from "@vibest/schema/issue"
import type { Project } from "@vibest/schema/project"
import type { AgentStatus, HarnessStatus, Session } from "@vibest/schema/session"

export interface TurnReply {
  readonly id: string
  readonly created: number
  readonly reply: string
}

export type SessionRef = typeof Session.Ref.Encoded

export const sessionKey = ({ environmentId, sessionId }: SessionRef): string => `${environmentId}:${sessionId}`

export const sameSession = (a: SessionRef, b: SessionRef): boolean =>
  a.environmentId === b.environmentId && a.sessionId === b.sessionId

export const NOT_CONNECTED = "Not connected to vibest"

export const MODS_OUTDATED = "The vibest mods need updating to match vibest"

export const UPDATE_MODS_PROMPT =
  "Update vibest's herdr-app mods to match the installed vibest. Run vibest --version; it prints vibest v<version>. Download vibest-herdr-app-<version>.tar.gz and SHA256SUMS from https://github.com/vibest-dev/vibest/releases/download/v<version>/ and check that the archive's SHA-256 is the one SHA256SUMS lists for it; stop if it is not. The herdr-app home is $HERDR_APP_HOME, or ~/.config/herdr-app when that is unset. Unpack the archive into a temporary folder. In the home, replace each vibest item the archive holds (mods/vibest-*/, layouts/vibest.*, themes/vibest-*) whole, writing it under a temporary name beside the old one and renaming it into place, and delete each vibest-* mod, vibest.* layout and vibest-* theme in the home that the archive does not hold. Merge the archive's keys.json into the home's keys.json: keep every binding already there, except one to a vibest-<mod>.<command> whose mod the archive does not hold, and add the archive's sections and keys that are missing; if the home has no keys.json yet, open herdr-app once first. Never touch settings.json or anything not named vibest. To customise a vibest mod, layout or theme, copy it under a name that does not start with vibest first: the next update replaces it."

export const REFUSED = "vibest refused the connection"

const CANNOT_WATCH: ReadonlySet<string> = new Set([NOT_CONNECTED, MODS_OUTDATED, REFUSED])

export const cannotWatch = (note: string): boolean => CANNOT_WATCH.has(note)

export const refusalNote = (tag: string): string => (tag === "ProtocolRejected" ? MODS_OUTDATED : REFUSED)

export type Activity = Exclude<AgentStatus, "unknown">

export interface VibestProject {
  readonly project: typeof Project.Info.Encoded
  readonly environmentId: string
  readonly changedAt: number
}

export interface VibestSession {
  readonly session: typeof Session.Info.Encoded
  readonly local: boolean
  readonly parent: string | null
  readonly address: string | null
  readonly status: AgentStatus
  readonly branch: string
}

export const shownStatus = (s: VibestSession): AgentStatus =>
  s.status === "unknown" && s.session.state === "running" ? "working" : s.status

export const runningInHc = (s: VibestSession): boolean => s.session.terminal?.runtime === "hc"

export type VibestEnvironment = typeof Environment.Info.Encoded

export const loginCommand = (environmentId: string): string => `vibest environment login ${environmentId}`

export type HarnessAvailability = HarnessStatus["type"]

export interface VibestHarness {
  readonly id: string
  readonly availability: HarnessAvailability
}

export interface HarnessList {
  readonly environmentId: string
  readonly harnesses: readonly VibestHarness[]
}

export interface SessionReply extends SessionRef {
  readonly reply: TurnReply
}

export interface VibestState {
  readonly projects: readonly VibestProject[]
  readonly sessions: readonly VibestSession[]
  readonly localEnvironmentId: string | null
  readonly environments: readonly VibestEnvironment[]
  readonly localKind: EnvironmentKind | null
  readonly note: string
}

export interface EnvironmentPlace {
  readonly environmentId: string
  readonly label: string | null
  readonly machine: string | null | undefined
}

export const hcMachine = (environment: VibestEnvironment): string | undefined =>
  environment.here?.find((item) => item.runtime === "hc")?.as

export const environmentPlace = (state: VibestState, environmentId: string): EnvironmentPlace => {
  if (environmentId === state.localEnvironmentId) return { environmentId, label: null, machine: null }
  const environment = state.environments.find((each) => each.environmentId === environmentId)

  if (!environment) return { environmentId, label: environmentId, machine: undefined }

  const duplicate = state.environments.some(
    (each) => each.environmentId !== environmentId && each.name === environment.name,
  )

  return {
    environmentId,
    label: duplicate ? `${environment.name} (${environmentId})` : environment.name,
    machine: hcMachine(environment),
  }
}

export type IssueUpdate = typeof Issue.Info.Encoded & { readonly environmentId: string }

export interface WatchedState extends VibestState {
  readonly harnesses: readonly HarnessList[]
  readonly issues: readonly IssueUpdate[]
  readonly replies: readonly SessionReply[]
}

const RANK = { blocked: 5, error: 4, working: 3, done: 2, idle: 1, unknown: 0 } as const satisfies Record<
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
  done: "done",
  error: "blocked",
  unknown: "unknown",
} as const satisfies Record<AgentStatus, "idle" | "working" | "blocked" | "done" | "unknown">

export const BUSY = {
  idle: false,
  working: true,
  blocked: true,
  done: false,
  error: false,
  unknown: false,
} as const satisfies Record<AgentStatus, boolean>

export const SHOWS_MARK = {
  idle: false,
  working: true,
  blocked: true,
  done: true,
  error: true,
  unknown: false,
} as const satisfies Record<AgentStatus, boolean>

export const isAgentStatus = (status: string): status is AgentStatus => status in STATUS_TONE

export const isBusy = (status: AgentStatus): boolean => BUSY[status]
