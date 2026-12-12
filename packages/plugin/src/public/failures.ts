import { Schema } from "effect"

export class SessionRefused extends Schema.TaggedError<SessionRefused>()("SessionRefused", { reason: Schema.String }) {}

export class ToolRefused extends Schema.TaggedError<ToolRefused>()("ToolRefused", { reason: Schema.String }) {}

export class SessionSendFailed extends Schema.TaggedError<SessionSendFailed>()("SessionSendFailed", {
  message: Schema.String,
}) {}

export class SessionStopFailed extends Schema.TaggedError<SessionStopFailed>()("SessionStopFailed", {
  message: Schema.String,
}) {}

export type Writable<T, K extends keyof T> = Omit<T, K> & { -readonly [P in K]: T[P] }

export type PluginOptions = Schema.JsonObject

export interface SessionFailures {
  readonly "start.before": SessionRefused
}

export interface AgentFailures {
  readonly "experimental.choose.before": SessionRefused
}

export interface ToolFailures {
  readonly "experimental.execute.before": ToolRefused
}
