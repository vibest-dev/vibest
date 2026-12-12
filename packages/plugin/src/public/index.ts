export { PluginPublic as PluginContext } from "@vibest/schema/plugin-public"

export { Session } from "@vibest/schema/session"

export { SessionRefused, SessionSendFailed, SessionStopFailed, ToolRefused, type PluginOptions } from "./failures.ts"

export type { SendInput as SessionSend } from "@vibest/schema/plugin-public"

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
