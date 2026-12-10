import { Schema } from "effect"

import { GuidedError } from "./error.ts"

export * as Mcp from "./mcp.ts"

export const ServerName = Schema.NonEmptyString.pipe(Schema.brand("Mcp.ServerName")).annotate({
  identifier: "McpServerName",
})

export type ServerName = typeof ServerName.Type

export const Protocol = Schema.Literals(["legacy", "auto", "2026-07-28"]).annotate({
  identifier: "McpProtocol",
})

export type Protocol = typeof Protocol.Type

export const ExposureMode = Schema.Literals(["skill", "router", "direct"]).annotate({
  identifier: "McpExposureMode",
})

export type ExposureMode = typeof ExposureMode.Type

export const TimeoutConfig = Schema.Struct({
  startupMs: Schema.optional(Schema.Number),
  catalogMs: Schema.optional(Schema.Number),
  executionMs: Schema.optional(Schema.Number),
}).annotate({ identifier: "McpTimeoutConfig" })

export type TimeoutConfig = typeof TimeoutConfig.Type

export const LocalServerConfig = Schema.Struct({
  type: Schema.Literal("local"),
  command: Schema.NonEmptyArray(Schema.String),
  directory: Schema.optional(Schema.String),
  environment: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  disabled: Schema.optional(Schema.Boolean),
  exposure: Schema.optional(ExposureMode),
  idleTimeoutMs: Schema.optional(Schema.Number),
  pool: Schema.optional(Schema.Boolean),
  codemode: Schema.optional(Schema.Boolean),
  includeTools: Schema.optional(Schema.Array(Schema.String)),
  excludeTools: Schema.optional(Schema.Array(Schema.String)),
  protocol: Schema.optional(Protocol),
  timeout: Schema.optional(TimeoutConfig),
}).annotate({ identifier: "McpLocalServerConfig" })

export type LocalServerConfig = typeof LocalServerConfig.Type

export const OAuthConfig = Schema.Struct({
  clientId: Schema.optional(Schema.String),
  clientSecret: Schema.optional(Schema.String),
  clientMetadataUrl: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  callbackPort: Schema.optional(Schema.Number),
  redirectUri: Schema.optional(Schema.String),
  authServerMetadataUrl: Schema.optional(Schema.String),
  authorizationParams: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  skipIssuerValidation: Schema.optional(Schema.Boolean),
}).annotate({ identifier: "McpOAuthConfig" })

export type OAuthConfig = typeof OAuthConfig.Type

export const RemoteServerConfig = Schema.Struct({
  type: Schema.Literal("remote"),
  url: Schema.NonEmptyString,
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  bearerToken: Schema.optional(Schema.String),
  oauth: Schema.optional(Schema.Union([OAuthConfig, Schema.Literal(false)])),
  disabled: Schema.optional(Schema.Boolean),
  exposure: Schema.optional(ExposureMode),
  idleTimeoutMs: Schema.optional(Schema.Number),
  pool: Schema.optional(Schema.Boolean),
  codemode: Schema.optional(Schema.Boolean),
  includeTools: Schema.optional(Schema.Array(Schema.String)),
  excludeTools: Schema.optional(Schema.Array(Schema.String)),
  protocol: Schema.optional(Protocol),
  timeout: Schema.optional(TimeoutConfig),
}).annotate({ identifier: "McpRemoteServerConfig" })

export type RemoteServerConfig = typeof RemoteServerConfig.Type

export const ServerConfig = Schema.Union([LocalServerConfig, RemoteServerConfig]).annotate({
  identifier: "McpServerConfig",
})

export type ServerConfig = typeof ServerConfig.Type

export const ConfigFile = Schema.Struct({
  mcpServers: Schema.Record(Schema.String, ServerConfig),
}).annotate({ identifier: "McpConfigFile" })

export type ConfigFile = typeof ConfigFile.Type

export const StatusConnected = Schema.Struct({ type: Schema.Literal("connected") }).annotate({
  identifier: "McpStatusConnected",
})

export const StatusPending = Schema.Struct({ type: Schema.Literal("pending") }).annotate({
  identifier: "McpStatusPending",
})

export const StatusIdle = Schema.Struct({ type: Schema.Literal("idle") }).annotate({
  identifier: "McpStatusIdle",
})

export const StatusDisabled = Schema.Struct({ type: Schema.Literal("disabled") }).annotate({
  identifier: "McpStatusDisabled",
})

export const StatusFailed = Schema.Struct({
  type: Schema.Literal("failed"),
  error: Schema.String,
}).annotate({ identifier: "McpStatusFailed" })

export const StatusNeedsAuth = Schema.Struct({
  type: Schema.Literal("needs_auth"),
  error: Schema.String,
  requiredScope: Schema.optional(Schema.String),
}).annotate({ identifier: "McpStatusNeedsAuth" })

export const Status = Schema.Union([
  StatusConnected,
  StatusPending,
  StatusIdle,
  StatusDisabled,
  StatusFailed,
  StatusNeedsAuth,
])
  .pipe(Schema.toTaggedUnion("type"))
  .annotate({ identifier: "McpStatus" })

export type Status = typeof Status.Type

export const ServerCapabilities = Schema.Struct({
  tools: Schema.Boolean,
  resources: Schema.Boolean,
  events: Schema.Boolean,
  skills: Schema.Boolean,
}).annotate({ identifier: "McpServerCapabilities" })

export type ServerCapabilities = typeof ServerCapabilities.Type

export const ServerInfo = Schema.Struct({
  name: ServerName,
  type: Schema.Literals(["local", "remote"]),
  exposure: ExposureMode,
  status: Status,
  title: Schema.optional(Schema.String),
  instructions: Schema.optional(Schema.String),
  toolCount: Schema.Number,
  capabilities: Schema.optional(ServerCapabilities),
  pooled: Schema.optional(Schema.Boolean),
  codemode: Schema.optional(Schema.Boolean),
  disabled: Schema.optional(Schema.Boolean),
  url: Schema.optional(Schema.String),
  command: Schema.optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "McpServerInfo" })

export type ServerInfo = typeof ServerInfo.Type

export const ToolInfo = Schema.Struct({
  server: ServerName,
  name: Schema.String,
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  signature: Schema.String,
  inputSchema: Schema.Record(Schema.String, Schema.Json),
  outputSchema: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  annotations: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
}).annotate({ identifier: "McpToolInfo" })

export type ToolInfo = typeof ToolInfo.Type

export const EventType = Schema.Struct({
  name: Schema.String,
  description: Schema.optional(Schema.String),
  delivery: Schema.optional(Schema.Array(Schema.String)),
  inputSchema: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  payloadSchema: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
}).annotate({ identifier: "McpEventType" })

export type EventType = typeof EventType.Type

export const EventError = Schema.Struct({
  code: Schema.Number,
  message: Schema.String,
  data: Schema.optional(Schema.Json),
}).annotate({ identifier: "McpEventError" })

export type EventError = typeof EventError.Type

export const EventMessageActive = Schema.Struct({
  type: Schema.Literal("active"),
  cursor: Schema.NullOr(Schema.String),
  truncated: Schema.Boolean,
}).annotate({ identifier: "McpEventMessageActive" })

export const EventMessageItem = Schema.Struct({
  type: Schema.Literal("event"),
  eventId: Schema.String,
  name: Schema.String,
  timestamp: Schema.String,
  data: Schema.Json,
  cursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "McpEventMessageItem" })

export const EventMessageHeartbeat = Schema.Struct({
  type: Schema.Literal("heartbeat"),
  cursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "McpEventMessageHeartbeat" })

export const EventMessageError = Schema.Struct({
  type: Schema.Literal("error"),
  error: EventError,
}).annotate({ identifier: "McpEventMessageError" })

export const EventMessage = Schema.Union([
  EventMessageActive,
  EventMessageItem,
  EventMessageHeartbeat,
  EventMessageError,
]).annotate({ identifier: "McpEventMessage" })

export type EventMessage = typeof EventMessage.Type

export const ResourceInfo = Schema.Struct({
  server: ServerName,
  name: Schema.String,
  uri: Schema.String,
  description: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
}).annotate({ identifier: "McpResourceInfo" })

export type ResourceInfo = typeof ResourceInfo.Type

export const CallContentText = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String,
}).annotate({ identifier: "McpCallContentText" })

export const CallContentMedia = Schema.Struct({
  type: Schema.Literal("media"),
  data: Schema.String,
  mimeType: Schema.String,
  uri: Schema.optional(Schema.String),
}).annotate({ identifier: "McpCallContentMedia" })

export const CallContent = Schema.Union([CallContentText, CallContentMedia]).annotate({
  identifier: "McpCallContent",
})

export type CallContent = typeof CallContent.Type

export const CallResult = Schema.Struct({
  isError: Schema.Boolean,
  structured: Schema.optional(Schema.Json),
  content: Schema.Array(CallContent),
  truncated: Schema.optional(Schema.Boolean),
  outputFile: Schema.optional(Schema.String),
}).annotate({ identifier: "McpCallResult" })

export type CallResult = typeof CallResult.Type

export const CallInput = Schema.Struct({
  arguments: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  maxBytes: Schema.optional(Schema.Number),
}).annotate({ identifier: "McpCallInput" })

export const SkillResource = Schema.Struct({
  uri: Schema.String,
  digest: Schema.optional(Schema.String),
  size: Schema.optional(Schema.Number),
}).annotate({ identifier: "McpSkillResource" })

export type SkillResource = typeof SkillResource.Type

export const SkillFrontmatter = Schema.Struct({
  name: Schema.String,
  description: Schema.optional(Schema.String),
}).annotate({ identifier: "McpSkillFrontmatter" })

export type SkillFrontmatter = typeof SkillFrontmatter.Type

export const SkillEntry = Schema.Struct({
  uri: Schema.String,
  frontmatter: SkillFrontmatter,
  resources: Schema.Array(SkillResource),
}).annotate({ identifier: "McpSkillEntry" })

export type SkillEntry = typeof SkillEntry.Type

export const ResourceContent = Schema.Struct({
  uri: Schema.String,
  mimeType: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  blob: Schema.optional(Schema.String),
}).annotate({ identifier: "McpResourceContent" })

export type ResourceContent = typeof ResourceContent.Type

export const ReadResourceResult = Schema.Struct({
  uri: Schema.String,
  contents: Schema.Array(ResourceContent),
  truncated: Schema.optional(Schema.Boolean),
  outputFile: Schema.optional(Schema.String),
}).annotate({ identifier: "McpReadResourceResult" })

export type ReadResourceResult = typeof ReadResourceResult.Type

export const ReadInput = Schema.Struct({
  uri: Schema.String,
  maxBytes: Schema.optional(Schema.Number),
}).annotate({ identifier: "McpReadInput" })

export class McpServerNotFound extends GuidedError<McpServerNotFound>()(
  "McpServerNotFound",
  {
    server: Schema.String,
    message: Schema.String,
  },
  404,
  () => ({ action: "Run `vibest mcp ls` and use a listed server." }),
) {}

export class McpToolNotFound extends GuidedError<McpToolNotFound>()(
  "McpToolNotFound",
  {
    server: Schema.String,
    tool: Schema.String,
    message: Schema.String,
  },
  404,
  (e) => ({ action: `Run \`vibest mcp get ${e.server}\` and use a listed tool.` }),
) {}

export class ToolCallError extends GuidedError<ToolCallError>()(
  "McpToolCallFailed",
  {
    server: Schema.String,
    tool: Schema.String,
    message: Schema.String,
  },
  502,
  (e) => ({
    action: `Check the arguments against \`vibest mcp get ${e.server} ${e.tool}\`; the tool may have run, so inspect its effect before retrying a write.`,
  }),
) {}

export class AuthError extends GuidedError<AuthError>()(
  "McpAuthRequired",
  {
    server: Schema.String,
    message: Schema.String,
    requiredScope: Schema.optional(Schema.String),
  },
  401,
  (e) => ({ action: `Ask the user to sign in to ${e.server} (\`vibest auth login ${e.server}\`).`, actionBy: "user" }),
) {}

export class ConfigError extends GuidedError<ConfigError>()(
  "InvalidMcpConfig",
  {
    message: Schema.String,
  },
  400,
  () => ({ action: "Fix the MCP server's settings as the message says, then retry; nothing was saved." }),
) {}
