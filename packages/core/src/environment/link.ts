import {
  type Environment,
  type EnvironmentIncompatible,
  type EnvironmentNotFound,
  EnvironmentUnavailable,
  type EnvironmentUpgradeFailed,
  inFlightAction,
  type NoCommit,
  type NoProject,
  type OutboxItem,
  type PromptTooLarge,
} from "@vibest/schema/environment"
import type {
  EndpointNotFound,
  EventDeliveryFailed,
  Forbidden,
  Unknown,
  UnsupportedMediaType,
} from "@vibest/schema/error"
import type { EventStream } from "@vibest/schema/event-stream"
import type { InvalidCursor } from "@vibest/schema/page"
import type { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import type { ProjectNotFound } from "@vibest/schema/project"
import type { Server } from "@vibest/schema/server"
import type {
  AgentNotFound,
  AmbiguousSession,
  ExecutionAllocationFailed,
  FilesTooLarge,
  RequestConflict,
  HarnessUnavailable,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  RuntimeIncompatible,
  RuntimeUnreachable,
  Session,
  SessionBusy,
  SessionNotFound,
} from "@vibest/schema/session"
import type { RemoteRunInput } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Data, Duration, type Effect, type PlatformError, Schema, type Scope, type Stream } from "effect"
import type { Headers, HttpClientRequest } from "effect/http"

import type { IdentityUnreadable } from "../identity.ts"
import type { SessionSelection } from "../session/store.ts"
import type { InviteCode } from "./invite-code.ts"

export * as Link from "./link.ts"

export const EXIT_WAIT = Duration.seconds(1)

export class EnvironmentDown extends Schema.TaggedError<EnvironmentDown>()("EnvironmentDown", {
  message: Schema.String,
  stop: Schema.optional(Schema.Literals(["mismatch", "different", "login", "refused"])),
  held: Schema.optional(Schema.Boolean),
}) {}

export class EnvironmentRejected extends Data.TaggedError("EnvironmentRejected")<{
  readonly environmentId: Environment.Id
  readonly message: string
  readonly defect: boolean
}> {}

export const unrejected = <E>(e: E | EnvironmentRejected, label?: string): E | EnvironmentUnavailable =>
  e instanceof EnvironmentRejected
    ? new EnvironmentUnavailable({
        environmentId: e.environmentId,
        status: "connected",
        message: e.message,
        ...(label !== undefined && { action: inFlightAction(label) }),
      })
    : e

export type Caller = {
  readonly projectId?: string | undefined
  readonly sessionId?: string | undefined
}

export type Lost = EnvironmentUnavailable | EnvironmentIncompatible | EnvironmentRejected

export type Refused = Forbidden | SessionNotFound | Unknown | EndpointNotFound | UnsupportedMediaType | Lost

export type SessionPage = {
  readonly data: ReadonlyArray<Session.Info>
  readonly cursor: { readonly next?: string | undefined }
}

export interface Answer {
  readonly status: number
  readonly headers: Headers.Headers
  readonly arrayBuffer: Effect.Effect<ArrayBuffer, Lost>
  readonly json: Effect.Effect<unknown, Lost>
  readonly stream: Stream.Stream<Uint8Array, EnvironmentUnavailable | EnvironmentIncompatible>
}

export interface Link {
  readonly name: Environment.Name
  readonly environmentId: Environment.Id
  readonly version: string
  readonly advice: (savedAs: string) => string
  readonly targetType: Environment.Target["type"]
  readonly offered: ReadonlySet<string>
  readonly exited: Effect.Effect<EnvironmentDown>
  readonly run: (
    input: RemoteRunInput,
    caller: Caller,
  ) => Effect.Effect<
    Session.Ack,
    | Refused
    | NoProject
    | NoCommit
    | PromptTooLarge
    | NoRuntime
    | RequestConflict
    | ExecutionAllocationFailed
    | HarnessUnavailable
    | NoHarnessChosen
    | NoCallingSession
    | SessionRefused
    | PluginsNotActive
    | AgentNotFound
    | RuntimeUnreachable
    | RuntimeIncompatible
    | SessionNotFound
  >
  readonly link: (
    edges: ReadonlyArray<Session.Edge>,
  ) => Effect.Effect<Session.Edges, Refused | SessionNotFound | AmbiguousSession>
  readonly unlink: (
    edges: ReadonlyArray<Session.Edge>,
  ) => Effect.Effect<Session.Edges, Refused | SessionNotFound | AmbiguousSession>
  readonly sessions: (
    query: SessionSelection & { readonly limit: number; readonly cursor?: string | undefined },
    caller: Caller,
  ) => Effect.Effect<SessionPage, Refused | SessionNotFound | ProjectNotFound | InvalidCursor>
  readonly send: (
    sessionId: string,
    input: Session.SendInput,
    caller: Caller,
  ) => Effect.Effect<
    Session.Ack,
    | Refused
    | RequestConflict
    | SessionNotFound
    | AmbiguousSession
    | SessionBusy
    | RuntimeUnreachable
    | NoRuntime
    | EnvironmentNotFound
    | FilesTooLarge
  >
  readonly outbox: Stream.Stream<OutboxItem, Refused>
  readonly ack: (itemIds: ReadonlyArray<string>) => Effect.Effect<void, Refused>
  readonly report: Effect.Effect<Environment.Report, Refused>
  readonly events: (
    types: ReadonlyArray<string> | undefined,
  ) => Stream.Stream<EventStream.Item, Refused | EventDeliveryFailed>
  readonly forward: (request: HttpClientRequest.HttpClientRequest) => Effect.Effect<Answer, Lost>
}

export type Route = Environment.Address | { readonly type: "invite"; readonly invite: InviteCode.Invite }

export interface Opened {
  readonly address: Environment.Address
  readonly hello: Environment.Report
  readonly version: string
  readonly link: Link
}

export interface Interface {
  readonly open: (
    name: Environment.Name,
    route: Route,
    savedAs?: string,
    labelFor?: (id: Environment.Id) => string,
  ) => Effect.Effect<Opened, EnvironmentDown, Scope.Scope>
  readonly version: (name: Environment.Name, address: Environment.Address) => Effect.Effect<string, EnvironmentDown>
  readonly upgrade: (
    name: Environment.Name,
    address: Environment.Address,
    input: Server.UpgradeInput,
  ) => Effect.Effect<void, EnvironmentDown | EnvironmentUpgradeFailed>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Link") {}

export const node = LayerNode.unbound<Service, Interface, IdentityUnreadable | PlatformError.PlatformError>(Service)
