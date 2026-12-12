import type { PublicEventOf as EventOf, PublicEventType as EventType, Session } from "@vibest/schema"
import type { Effect, Scope, Stream } from "effect"

import type {
  ChooseBefore as Choose,
  ChooseWrites,
  ExecuteBefore as Execute,
  SessionInfo as Info,
  StartBefore as Start,
  StartWrites,
} from "./events.ts"
import type {
  AgentFailures,
  PluginOptions,
  SessionFailures,
  SessionSendFailed,
  SessionStopFailed,
  ToolFailures,
  Writable,
} from "./failures.ts"

export type { EventOf, EventType }

type SessionSend = Session.SendInput

export type StartBefore = Writable<typeof Start.Type, keyof typeof StartWrites.fields>

export type ChooseBefore = Writable<typeof Choose.Type, keyof typeof ChooseWrites.fields>

export type ExecuteBefore = typeof Execute.Type

export type SessionInfo = typeof Info.Type

export interface SessionHooks {
  readonly "start.before": StartBefore
}

export interface AgentHooks {
  readonly "experimental.choose.before": ChooseBefore
}

export interface ToolHooks {
  readonly "experimental.execute.before": ExecuteBefore
}

export interface Registration {
  readonly dispose: Effect.Effect<void>
}

type Hook<Spec, Failures extends Record<keyof Spec, unknown>> = <Name extends keyof Spec>(
  name: Name,
  callback: (event: Spec[Name]) => Effect.Effect<void, Failures[Name]>,
) => Effect.Effect<Registration, never, Scope.Scope>

type Subscribed<Kind extends "stream" | "list", T extends EventType> = Kind extends "stream"
  ? Stream.Stream<EventOf<T>>
  : AsyncIterable<EventOf<T>>

type Subscribe<Kind extends "stream" | "list"> = {
  (): Subscribed<Kind, EventType>
  <const T extends readonly [EventType, ...ReadonlyArray<EventType>]>(input: {
    readonly types: T
  }): Subscribed<Kind, T[number] & EventType>
  (input?: { readonly types?: ReadonlyArray<EventType> }): Subscribed<Kind, EventType>
}

export interface Context {
  readonly options: PluginOptions
  readonly session: {
    readonly hook: Hook<SessionHooks, SessionFailures>
    readonly list: () => Effect.Effect<ReadonlyArray<SessionInfo>>
    readonly get: (sessionId: string) => Effect.Effect<SessionInfo | undefined>
    readonly send: (sessionId: string, input: SessionSend) => Effect.Effect<void, SessionSendFailed>
    readonly stop: (sessionId: string) => Effect.Effect<boolean, SessionStopFailed>
  }
  readonly event: {
    readonly subscribe: Subscribe<"stream">
  }
  readonly agent: { readonly hook: Hook<AgentHooks, AgentFailures> }
  readonly tool: { readonly hook: Hook<ToolHooks, ToolFailures> }
  readonly experimental: {
    readonly session: {
      readonly status: (sessionId: string) => Effect.Effect<Session.Status | undefined>
    }
  }
}

export interface Plugin {
  readonly id: string
  readonly effect: (context: Context) => Effect.Effect<void, never, Scope.Scope>
}

type Awaitable<A> = Promise<A> | A

export interface PromiseRegistration {
  readonly dispose: () => Promise<void>
}

type PromiseHook<Spec> = <Name extends keyof Spec>(
  name: Name,
  callback: (event: Spec[Name]) => Awaitable<void>,
) => Promise<PromiseRegistration>

export interface PromiseContext {
  readonly options: PluginOptions
  readonly log: {
    readonly debug: (message: string) => void
    readonly info: (message: string) => void
    readonly warn: (message: string) => void
    readonly error: (message: string) => void
  }
  readonly session: {
    readonly hook: PromiseHook<SessionHooks>
    readonly list: () => Promise<ReadonlyArray<SessionInfo>>
    readonly get: (sessionId: string) => Promise<SessionInfo | undefined>
    readonly send: (sessionId: string, input: SessionSend) => Promise<void>
    readonly stop: (sessionId: string) => Promise<boolean>
  }
  readonly event: {
    readonly subscribe: Subscribe<"list">
  }
  readonly agent: { readonly hook: PromiseHook<AgentHooks> }
  readonly tool: { readonly hook: PromiseHook<ToolHooks> }
  readonly experimental: {
    readonly session: {
      readonly status: (sessionId: string) => Promise<Session.Status | undefined>
    }
  }
}

export type Cleanup = () => Promise<void> | void

export interface PromisePlugin {
  readonly id: string
  readonly setup: (context: PromiseContext) => Promise<Cleanup | void> | Cleanup | void
}

export const define = <P extends Plugin | PromisePlugin>(plugin: P): P => plugin
