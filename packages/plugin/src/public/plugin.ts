import type { Generate, PublicEventOf as EventOf, PublicEventType as EventType, Session } from "@vibest/schema"
import { Predicate, type Effect, type Scope, type Stream } from "effect"

import type {
  ChooseBefore as Choose,
  ChooseWrites,
  ExecuteBefore as Execute,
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

export type StartBefore = Writable<typeof Start.Type, keyof typeof StartWrites.fields>

export type ChooseBefore = Writable<typeof Choose.Type, keyof typeof ChooseWrites.fields>

export type ExecuteBefore = typeof Execute.Type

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
    readonly list: () => Effect.Effect<ReadonlyArray<Session.Info>>
    readonly get: (sessionId: string) => Effect.Effect<Session.Info | undefined>
    readonly send: (sessionId: string, input: Session.SendInput) => Effect.Effect<void, SessionSendFailed>
    readonly stop: (sessionId: string) => Effect.Effect<boolean, SessionStopFailed>
  }
  readonly event: {
    readonly subscribe: Subscribe<"stream">
  }
  readonly agent: { readonly hook: Hook<AgentHooks, AgentFailures> }
  readonly tool: { readonly hook: Hook<ToolHooks, ToolFailures> }
  readonly experimental: {
    readonly generate: {
      readonly decisions: (
        request: Generate.DecisionRequest,
      ) => Effect.Effect<Generate.DecisionResult, Generate.DecisionError>
    }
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
    readonly list: () => Promise<ReadonlyArray<Session.Info>>
    readonly get: (sessionId: string) => Promise<Session.Info | undefined>
    readonly send: (sessionId: string, input: Session.SendInput) => Promise<void>
    readonly stop: (sessionId: string) => Promise<boolean>
  }
  readonly event: {
    readonly subscribe: Subscribe<"list">
  }
  readonly agent: { readonly hook: PromiseHook<AgentHooks> }
  readonly tool: { readonly hook: PromiseHook<ToolHooks> }
  readonly experimental: {
    readonly generate: {
      readonly decisions: (request: Generate.DecisionRequest) => Promise<Generate.DecisionResult>
    }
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

type Defined = (Plugin & { readonly setup?: never }) | (PromisePlugin & { readonly effect?: never })

export const define = <P extends Defined>(plugin: P): P => {
  const effect = Predicate.hasProperty(plugin, "effect") && Predicate.isFunction(plugin.effect)
  const setup = Predicate.hasProperty(plugin, "setup") && Predicate.isFunction(plugin.setup)

  if (effect === setup) {
    throw new Error("Plugin.define requires exactly one of effect or setup")
  }

  return plugin
}
