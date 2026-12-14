import type {
  EndpointNotFound,
  EventDeliveryFailed,
  Forbidden,
  Unknown,
  UnsupportedMediaType,
} from "@vibest/schema/error"
import type { EventStream } from "@vibest/schema/event-stream"
import type { AmbiguousIssue, IssueNotFound, InvalidIssue } from "@vibest/schema/issue"
import {
  type Machine,
  type MachineIncompatible,
  type MachineLoad,
  type MachineNotFound,
  MachineUnavailable,
  type NoCommit,
  type NoProject,
  type OutboxItem,
  type PromptTooLarge,
} from "@vibest/schema/machine"
import type { InvalidCursor } from "@vibest/schema/page"
import type { PluginsNotActive, SessionRefused } from "@vibest/schema/plugin"
import type { ProjectNotFound } from "@vibest/schema/project"
import type {
  AgentNotFound,
  AmbiguousSession,
  ExecutionAllocationFailed,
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

export * as Link from "./link.ts"

export const EXIT_WAIT = Duration.seconds(1)

export class MachineDown extends Schema.TaggedError<MachineDown>()("MachineDown", {
  message: Schema.String,
  stop: Schema.optional(Schema.Literals(["mismatch", "different", "login"])),
  held: Schema.optional(Schema.Boolean),
}) {}

export class MachineRejected extends Data.TaggedError("MachineRejected")<{
  readonly machine: string
  readonly message: string
  readonly defect: boolean
}> {}

export const unrejected = <E>(e: E | MachineRejected): E | MachineUnavailable =>
  e instanceof MachineRejected
    ? new MachineUnavailable({ machine: e.machine, status: "connected", message: e.message })
    : e

export type Caller = {
  readonly projectId?: string | undefined
  readonly sessionId?: string | undefined
}

export type Lost = MachineUnavailable | MachineIncompatible | MachineRejected

export type Refused = Forbidden | SessionNotFound | Unknown | EndpointNotFound | UnsupportedMediaType | Lost

export type SessionPage = {
  readonly data: ReadonlyArray<Session.Info>
  readonly cursor: { readonly next?: string | undefined }
}

export interface Answer {
  readonly status: number
  readonly headers: Headers.Headers
  readonly text: Effect.Effect<string, Lost>
  readonly json: Effect.Effect<unknown, Lost>
  readonly stream: Stream.Stream<Uint8Array, MachineUnavailable | MachineIncompatible>
}

export interface Link {
  readonly name: string
  readonly version: string
  readonly advice: string
  readonly offered: ReadonlySet<string>
  readonly exited: Effect.Effect<void>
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
    query: {
      readonly stopped?: boolean | undefined
      readonly unarchived?: boolean | undefined
      readonly limit: number
      readonly cursor?: string | undefined
    },
    caller: Caller,
  ) => Effect.Effect<
    SessionPage,
    Refused | SessionNotFound | ProjectNotFound | IssueNotFound | AmbiguousIssue | InvalidIssue | InvalidCursor
  >
  readonly send: (
    sessionId: string,
    input: Session.SendInput,
    caller: Caller,
  ) => Effect.Effect<
    Session.Ack,
    Refused | SessionNotFound | AmbiguousSession | SessionBusy | RuntimeUnreachable | NoRuntime | MachineNotFound
  >
  readonly load: Effect.Effect<MachineLoad, Refused | SessionNotFound | MachineNotFound>
  readonly outbox: Stream.Stream<OutboxItem, Refused>
  readonly ack: (itemIds: ReadonlyArray<string>) => Effect.Effect<void, Refused>
  readonly events: (
    types: ReadonlyArray<EventStream.Item["type"]> | undefined,
  ) => Stream.Stream<EventStream.Item, Refused | EventDeliveryFailed>
  readonly forward: (request: HttpClientRequest.HttpClientRequest) => Effect.Effect<Answer, Lost>
}

export interface Opened {
  readonly hello: Machine.Report
  readonly version: string
  readonly link: Link
}

export interface Interface {
  readonly open: (name: string, target: string, saved?: boolean) => Effect.Effect<Opened, MachineDown, Scope.Scope>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Link") {}

export const node = LayerNode.unbound<Service, Interface, IdentityUnreadable | PlatformError.PlatformError>(Service)
