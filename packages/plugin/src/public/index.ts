export { PluginContext, Session } from "@vibest/schema"

export type SessionSend = import("@vibest/schema").Session.SendInput

export { SessionRefused, SessionSendFailed, SessionStopFailed, ToolRefused, type PluginOptions } from "./failures.ts"

export * as Plugin from "./plugin.ts"

export type {
  AgentHooks,
  ChooseBefore,
  Cleanup,
  Context,
  EventOf,
  EventType,
  ExecuteBefore,
  PromiseContext,
  PromisePlugin,
  PromiseRegistration,
  Registration,
  SessionHooks,
  SessionInfo,
  StartBefore,
  ToolHooks,
} from "./plugin.ts"
