import type { PublicEventOf as EventOf, PublicEventType as EventType } from "@vibest/schema/durable-event-manifest"
import type { Session } from "@vibest/schema/session"

import type { PluginOptions, SessionSend, SessionStop, Writable } from "../domain.ts"
import type {
  ChooseBefore as Choose,
  ChooseWrites,
  ExecuteBefore as Execute,
  SessionInfo as Info,
  StartBefore as Start,
  StartWrites,
} from "./events.ts"

export type { EventOf, EventType }

export type StartBefore = Writable<typeof Start.Type, keyof typeof StartWrites.fields>

export type ChooseBefore = Writable<typeof Choose.Type, keyof typeof ChooseWrites.fields>

export type ExecuteBefore = typeof Execute.Type

export type SessionInfo = typeof Info.Type

type Awaitable<A> = Promise<A> | A

export interface Registration {
  readonly dispose: () => Promise<void>
}

export interface SessionHooks {
  readonly "start.before": StartBefore
}

export interface AgentHooks {
  readonly "experimental.choose.before": ChooseBefore
}

export interface ToolHooks {
  readonly "experimental.execute.before": ExecuteBefore
}

type Hook<Spec> = <Name extends keyof Spec>(
  name: Name,
  callback: (event: Spec[Name]) => Awaitable<void>,
) => Promise<Registration>

export interface Context {
  readonly options: PluginOptions
  readonly session: {
    readonly hook: Hook<SessionHooks>
    readonly list: () => Promise<ReadonlyArray<SessionInfo>>
    readonly get: (sessionId: string) => Promise<SessionInfo | undefined>
    readonly send: (sessionId: string, input: SessionSend) => Promise<void>
  }
  readonly event: {
    readonly subscribe: <T extends EventType = EventType>(input?: {
      readonly types?: ReadonlyArray<T>
    }) => AsyncIterable<EventOf<T>>
  }
  readonly agent: { readonly hook: Hook<AgentHooks> }
  readonly tool: { readonly hook: Hook<ToolHooks> }
  readonly experimental: {
    readonly session: {
      readonly status: (sessionId: string) => Promise<Session.Status | undefined>
      readonly stop: (sessionId: string, options?: SessionStop) => Promise<boolean>
    }
  }
}

export type Cleanup = () => Promise<void> | void

export interface Plugin {
  readonly id: string
  readonly setup: (context: Context) => Promise<Cleanup | void> | Cleanup | void
}

export const define = (plugin: Plugin) => plugin
