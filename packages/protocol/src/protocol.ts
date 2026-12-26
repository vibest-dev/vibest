import { encodeHeaderValue } from "@vibest/schema/header"
import {
  DIRECTORY_HEADER,
  GENERATION_HEADER,
  HARNESS_HEADER,
  harnessHeaderValue,
  PROJECT_HEADER,
  PROTOCOL_HEADER,
  SESSION_HEADER,
  sessionHeaderValue,
  USER_AGENT_HEADER,
  userAgentOf,
  VIA_HEADER,
  viaOf,
} from "@vibest/schema/headers"
import { Taken } from "@vibest/schema/session"
import { PROTOCOL } from "@vibest/schema/version"
import { Option, Schema } from "effect"

export const MISMATCH_ACTION = "vibest upgrade"

export const RESTART_AGENTS_ACTION = "vibest server restart --agents"

export const mismatchAction = (caller: number | undefined, server: number) =>
  caller !== undefined && caller > server ? `\`${MISMATCH_ACTION}\`` : `\`${RESTART_AGENTS_ACTION}\` in a new terminal`

export type ProtocolMismatch = {
  readonly protocol: number
  readonly version: string
  readonly message: string
}

export const protocolMismatch = (
  caller: number | undefined,
  server: number,
  version: string,
  callerVersion?: string,
): ProtocolMismatch => ({
  protocol: server,
  version,
  message:
    caller !== undefined && caller > server
      ? `vibestd is older (${version}); run ${MISMATCH_ACTION}`
      : `${callerVersion ? `this agent runs vibest ${callerVersion}` : "the caller runs an older vibest"} (protocol ${caller ?? "none"}), vibestd runs ${version} (protocol ${server}); run ${RESTART_AGENTS_ACTION} in a new terminal to restart the agents on it`,
})

export const GENERATION = 44

export const ProjectHeaders = Schema.Struct({ [PROJECT_HEADER]: Schema.optional(Schema.String) }).annotate({
  identifier: "ProjectHeaders",
})

export type PeerCaller = {
  readonly projectId?: string | undefined
  readonly sessionId?: string | undefined
}

export const peerHeaders = (environmentId: string, caller: PeerCaller = {}) => ({
  [GENERATION_HEADER]: String(GENERATION),
  [VIA_HEADER]: viaOf(environmentId),
  ...(caller.sessionId !== undefined && { [SESSION_HEADER]: caller.sessionId }),
  ...(caller.projectId !== undefined && { [PROJECT_HEADER]: caller.projectId }),
})

export const TAKE_ROUTE = "/api/inbox/take"
export const WAIT_ROUTE = "/api/inbox/wait"
const HOOK_KINDS = ["ready", "execution-end", "prompt", "guard", "request", "state", "live"] as const

export type HookKind = (typeof HOOK_KINDS)[number]

export const hookRoute = (harness: string, hook: HookKind) => `/api/hook/${harness}/${hook}`

const decodeTaken = Schema.decodeUnknownOption(Taken)

export const isTaken = (body: unknown): body is Taken => Option.isSome(decodeTaken(body))

export type SessionIdentity = {
  readonly sessionId: string
  readonly projectId?: string | undefined
  readonly harnessSessionId?: string | undefined
  readonly harness?: string | undefined
  readonly directory?: string | undefined
  readonly pluginVersion?: string | undefined
  readonly process?: string | undefined
}

const presentHeaders = (headers: ReadonlyArray<readonly [string, string | undefined]>) =>
  Object.fromEntries(headers.flatMap(([name, value]) => (value ? [[name, value] as const] : [])))

export const sessionHeaders = (who: SessionIdentity) => ({
  [PROTOCOL_HEADER]: String(PROTOCOL),
  [SESSION_HEADER]: sessionHeaderValue(who.sessionId, who.process),
  ...presentHeaders([
    [PROJECT_HEADER, who.projectId],
    [HARNESS_HEADER, who.harness === undefined ? undefined : harnessHeaderValue(who.harness, who.harnessSessionId)],
    [DIRECTORY_HEADER, who.directory === undefined ? undefined : encodeHeaderValue(who.directory)],
    [USER_AGENT_HEADER, userAgentOf(who.harness, who.pluginVersion)],
  ]),
})

export const CAPABILITIES = {
  http: true,
  requests: true,
  watch: true,
  events: true,
  projects: true,
  stop: true,
  mcp: true,
  codemode: true,
  automation: true,
  harnessSetup: true,
  heapDump: true,
} as const
