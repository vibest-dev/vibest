import type { Environment, EnvironmentKind } from "@vibest/schema/environment"
import type { Issue } from "@vibest/schema/issue"
import type { Project } from "@vibest/schema/project"
import type { AgentStatus, HarnessInfo, HarnessStatus, Session } from "@vibest/schema/session"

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

export const LAYOUT_TOO_OLD = "This layout is too old"

export const VIBEST_TOO_OLD = "Vibest is too old"

export const REFUSED = "vibest refused the connection"

const CANNOT_WATCH: ReadonlySet<string> = new Set([NOT_CONNECTED, LAYOUT_TOO_OLD, VIBEST_TOO_OLD, REFUSED])

export const cannotWatch = (note: string): boolean => CANNOT_WATCH.has(note)

export const refusalNote = (tag: string, protocol: number, own: number, generation: number | null = null): string => {
  if (
    tag !== "ProtocolRejected" ||
    generation !== null ||
    !Number.isFinite(protocol) ||
    protocol <= 0 ||
    protocol === own
  )
    return REFUSED

  return protocol < own ? VIBEST_TOO_OLD : LAYOUT_TOO_OLD
}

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
  readonly parentEnvironmentId?: string
  readonly address: string | null
  readonly status: AgentStatus
  readonly branch: string
  readonly published?: boolean | undefined
  readonly away?: boolean | undefined
}

export const starterOf = ({ session, parent, parentEnvironmentId }: VibestSession): SessionRef | null =>
  parent === null ? null : { environmentId: parentEnvironmentId ?? session.environmentId, sessionId: parent }

export const failureOf = ({ execution }: VibestSession["session"]): string | null =>
  execution?.outcome === "failed" || execution?.outcome === "not_started" ? execution.summary : null

export const shownStatus = ({ session, status, away }: VibestSession): AgentStatus => {
  if (away) return "unknown"

  const live = status === "unknown" && session.state === "running" ? "working" : status

  if (session.needs === undefined || live === "working" || live === "blocked" || live === "error") return live

  if (session.needs !== null && failureOf(session) !== null) return "error"

  if (session.needs === "look") return "done"

  return live === "done" ? "idle" : live
}

export const runningInHc = (s: VibestSession): boolean => s.session.terminal?.runtime === "hc"

export const runningAgents = (sessions: readonly VibestSession[], parent: SessionRef): VibestSession[] =>
  sessions
    .filter((s) => s.session.environmentId === parent.environmentId && s.session.parentSessionId === parent.sessionId)
    .flatMap((s) => [...runningAgents(sessions, s.session), ...(runningInHc(s) ? [s] : [])])

export type VibestEnvironment = typeof Environment.Info.Encoded

const sharesName = (environments: readonly VibestEnvironment[], { environmentId, name }: VibestEnvironment): boolean =>
  environments.some((each) => each.environmentId !== environmentId && each.name === name)

export const loginCommand = (environments: readonly VibestEnvironment[], environment: VibestEnvironment): string =>
  `vibest environment login ${sharesName(environments, environment) ? environment.environmentId : environment.name}`

export type HarnessAvailability = HarnessStatus["type"]

export interface VibestHarness {
  readonly id: string
  readonly availability: HarnessAvailability
  readonly fix?: readonly string[]
  readonly switchModel?: NonNullable<HarnessInfo["switchModel"]>
}

export interface HarnessList {
  readonly environmentId: string
  readonly harnesses: readonly VibestHarness[]
}

export interface SessionReply extends SessionRef {
  readonly reply: TurnReply
}

export interface VibestState {
  readonly pastSessionEvents?: Readonly<Record<string, string>>
  readonly archivedTitles?: Readonly<Record<string, string>>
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

const inHc = (environment: VibestEnvironment) => environment.here?.find((item) => item.runtime === "hc")

export const hcMachine = (environment: VibestEnvironment): string | undefined => inHc(environment)?.as

export const environmentDown = (state: VibestState, environmentId: string): string | null => {
  if (cannotWatch(state.note)) return state.note

  const environment = state.environments.find((each) => each.environmentId === environmentId)

  return environment && environment.status !== "connected"
    ? (environment.why ?? `${environment.name} is ${environment.status.replaceAll("_", " ")}`)
    : null
}

export const isDisconnected = (state: VibestState, environmentId: string): boolean =>
  environmentDown(state, environmentId) !== null

export const downEnvironments = (state: VibestState): ReadonlySet<string> => {
  const ids = [state.localEnvironmentId, ...state.environments.map((each) => each.environmentId)]

  return new Set(ids.filter((id) => id !== null).filter((id) => isDisconnected(state, id)))
}

export const withAway = (state: VibestState, agent: VibestSession): VibestSession => ({
  ...agent,
  away: isDisconnected(state, agent.session.environmentId) || undefined,
})

export const hiddenTerminalNote = (state: VibestState, session: VibestSession["session"]): string | null => {
  const terminal = session.terminal

  if (!terminal) return null

  const environmentId = terminal.environmentId ?? session.environmentId

  return (
    environmentDown(state, environmentId) ??
    state.environments
      .find((each) => each.environmentId === environmentId)
      ?.here?.find((item) => item.runtime === terminal.runtime)?.note ??
    null
  )
}

export const environmentPlace = (state: VibestState, environmentId: string): EnvironmentPlace => {
  if (environmentId === state.localEnvironmentId) return { environmentId, label: null, machine: null }
  const environment = state.environments.find((each) => each.environmentId === environmentId)

  if (!environment) return { environmentId, label: environmentId, machine: undefined }

  return {
    environmentId,
    label: sharesName(state.environments, environment) ? `${environment.name} (${environmentId})` : environment.name,
    machine: inHc(environment)?.visible === true ? hcMachine(environment) : undefined,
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

export const STATUS_LABEL: Record<AgentStatus, string | null> = {
  idle: null,
  working: "Working",
  blocked: "Needs you",
  done: "Done",
  error: "Error",
  unknown: null,
}

export const statusLabel = (status: AgentStatus): string => STATUS_LABEL[status] ?? "Idle"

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

export const relativeTime = (at: number | null, now: number): string => {
  if (at === null) return ""

  const minutes = Math.floor(Math.max(0, now - at) / 60_000)

  if (minutes < 1) return "now"

  if (minutes < 60) return `${minutes}m`

  const hours = Math.floor(minutes / 60)

  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}
