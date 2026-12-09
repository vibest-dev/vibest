import { encodeHeaderValue } from "@vibest/schema/header"
import {
  CALLER_HEADER,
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

export const MISMATCH_ACTION = "vibest update"

export type ProtocolMismatch = {
  readonly protocol: number
  readonly version: string
  readonly message: string
  readonly action: string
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
      : `this agent runs ${callerVersion ? `vibest ${callerVersion}` : "an older vibest"} (protocol ${caller ?? "none"}), vibestd runs ${version} (protocol ${server}); run ${MISMATCH_ACTION} to restart this agent on it`,
  action: MISMATCH_ACTION,
})

export const GENERATION = 7

export const ProjectHeaders = Schema.Struct({ [PROJECT_HEADER]: Schema.optional(Schema.String) }).annotate({
  identifier: "ProjectHeaders",
})

export type PeerCaller = {
  readonly projectId?: string | undefined
  readonly sessionId?: string | undefined
}

export const peerHeaders = (machineId: string, caller: PeerCaller = {}) => ({
  [GENERATION_HEADER]: String(GENERATION),
  [VIA_HEADER]: viaOf(machineId),
  [CALLER_HEADER]: caller.sessionId === undefined ? "user" : "session",
  ...(caller.sessionId !== undefined && { [SESSION_HEADER]: caller.sessionId }),
  ...(caller.projectId !== undefined && { [PROJECT_HEADER]: caller.projectId }),
})

export const TAKE_ROUTE = "/api/inbox/take"
export const WAIT_ROUTE = "/api/inbox/wait"
export const READY_ROUTE = "/api/hook/ready"

const HOOK_KINDS = ["execution-end", "prompt", "guard"] as const

export type HookKind = (typeof HOOK_KINDS)[number]

export const hookRoute = (harness: string, hook: HookKind) => `/api/hook/${harness}/${hook}`

const decodeTaken = Schema.decodeUnknownOption(Taken)

export const isTaken = (body: unknown): body is Taken => Option.isSome(decodeTaken(body))

export type SessionIdentity = {
  readonly sessionId: string
  readonly projectId?: string | undefined
  readonly harnessSessionId?: string | undefined
  readonly harness?: string | undefined
  readonly cwd?: string | undefined
  readonly pluginVersion?: string | undefined
  readonly process?: string | undefined
}

const presentHeaders = (headers: ReadonlyArray<readonly [string, string | undefined]>) =>
  Object.fromEntries(headers.flatMap(([name, value]) => (value ? [[name, value] as const] : [])))

export const sessionHeaders = (who: SessionIdentity) => ({
  [PROTOCOL_HEADER]: String(PROTOCOL),
  [CALLER_HEADER]: "session",
  [SESSION_HEADER]: sessionHeaderValue(who.sessionId, who.process),
  ...presentHeaders([
    [PROJECT_HEADER, who.projectId],
    [HARNESS_HEADER, who.harness === undefined ? undefined : harnessHeaderValue(who.harness, who.harnessSessionId)],
    [DIRECTORY_HEADER, who.cwd === undefined ? undefined : encodeHeaderValue(who.cwd)],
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
