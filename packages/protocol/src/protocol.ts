import type { CallerHarness } from "@vibest/schema/event"
import { encodeHeaderValue } from "@vibest/schema/header"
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

export const PROTOCOL_HEADER = "vibest-protocol"
export const GENERATION_HEADER = "vibest-generation"
export const GENERATION = 6
export const TOKEN_HEADER = "vibest-token"
export const CALLER_HEADER = "vibest-caller"
export const SESSION_HEADER = "vibest-session-id"
export const PROJECT_HEADER = "vibest-project-id"
export const MACHINE_HEADER = "vibest-machine"

export const ProjectHeaders = Schema.Struct({ [PROJECT_HEADER]: Schema.optional(Schema.String) }).annotate({
  identifier: "ProjectHeaders",
})

export const HARNESS_SESSION_HEADER = "vibest-harness-session-id"
export const HARNESS_HEADER = "vibest-harness"
export const HOST_HEADER = "vibest-host"
export const HOST_SESSION_HEADER = "vibest-host-session-id"
export const CWD_HEADER = "vibest-cwd"
export const RUNTIME_HEADER = "vibest-runtime"
export const PLUGIN_VERSION_HEADER = "vibest-plugin-version"
export const PROCESS_HEADER = "vibest-process"
export const REMOTE_HEADER = "vibest-remote"
export const REMOTE_PROJECT_HEADER = "vibest-remote-project"

export const REMOTE_BY_HEADER = "vibest-remote-by"
export const REMOTE_BY_USER = "user"

export const remoteHeaders = (remote: string, project?: string, by?: string) => ({
  [GENERATION_HEADER]: String(GENERATION),
  [CALLER_HEADER]: "remote",
  [REMOTE_HEADER]: remote,
  ...(project !== undefined && { [REMOTE_PROJECT_HEADER]: project }),
  ...(by !== undefined && { [REMOTE_BY_HEADER]: by }),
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
  readonly runtime?: string | undefined
  readonly pluginVersion?: string | undefined
  readonly process?: string | undefined
}

const presentHeaders = (headers: ReadonlyArray<readonly [string, string | undefined]>) =>
  Object.fromEntries(headers.flatMap(([name, value]) => (value ? [[name, value] as const] : [])))

export const sessionHeaders = (who: SessionIdentity) => ({
  [PROTOCOL_HEADER]: String(PROTOCOL),
  [CALLER_HEADER]: "session",
  [SESSION_HEADER]: who.sessionId,
  ...presentHeaders([
    [PROJECT_HEADER, who.projectId],
    [HARNESS_SESSION_HEADER, who.harnessSessionId],
    [HARNESS_HEADER, who.harness],
    [CWD_HEADER, who.cwd === undefined ? undefined : encodeHeaderValue(who.cwd)],
    [RUNTIME_HEADER, who.runtime],
    [PLUGIN_VERSION_HEADER, who.pluginVersion],
    [PROCESS_HEADER, who.process],
  ]),
})

export const callerHarnessHeaders = (declared: CallerHarness) =>
  presentHeaders([
    [HARNESS_HEADER, declared.harness],
    [HARNESS_SESSION_HEADER, declared.harnessSessionId],
    [HOST_HEADER, declared.host],
    [HOST_SESSION_HEADER, declared.hostSessionId],
  ])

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
