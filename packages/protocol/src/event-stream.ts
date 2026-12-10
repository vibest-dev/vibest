import { PublicEvents } from "@vibest/schema/durable-event-manifest"
import { Event } from "@vibest/schema/event"
import { MachineName, ProjectId, SessionId } from "@vibest/schema/id"
import { Issue } from "@vibest/schema/issue"
import { ListedMachine, MachineKind } from "@vibest/schema/machine"
import { HarnessInfo } from "@vibest/schema/session"
import { Schema } from "effect"

import { ProjectRow, WatchSession } from "./schemas.ts"

export * as EventStream from "./event-stream.ts"

export const ServerConnected = Event.ephemeral({
  type: "server.connected",
  schema: {
    machineKind: Schema.optional(MachineKind),
    projects: Schema.Array(ProjectRow),
    sessions: Schema.Array(WatchSession),
    machines: Schema.Array(ListedMachine),
    harnesses: Schema.Array(HarnessInfo),
  },
})

export const ProjectUpdated = Event.ephemeral({ type: "project.updated", schema: { project: ProjectRow } })

export const ProjectRemoved = Event.ephemeral({ type: "project.removed", schema: { projectId: ProjectId } })

export const SessionUpdated = Event.ephemeral({ type: "session.updated", schema: { session: WatchSession } })

export const SessionRemoved = Event.ephemeral({
  type: "session.removed",
  schema: { sessionId: SessionId, projectId: ProjectId },
})

export const MachineUpdated = Event.ephemeral({ type: "machine.updated", schema: { machine: ListedMachine } })

export const HarnessUpdated = Event.ephemeral({ type: "harness.updated", schema: { harness: HarnessInfo } })

export const IssueUpdated = Event.ephemeral({ type: "issue.updated", schema: { issue: Issue.Info } })

export const ViewEvents = Event.inventory(
  ServerConnected,
  ProjectUpdated,
  ProjectRemoved,
  SessionUpdated,
  SessionRemoved,
  MachineUpdated,
  HarnessUpdated,
  IssueUpdated,
)

export const Definitions = Event.inventory(...ViewEvents, ...PublicEvents)

type Envelope = {
  readonly eventId: typeof Event.ID
  readonly createdAt: typeof Schema.Int
  readonly machine: Schema.optional<typeof MachineName>
}

type Wire<D extends Event.Definition> = D extends Event.DurableDefinition
  ? Schema.Struct<
      Envelope & {
        readonly type: Schema.Literal<D["type"]>
        readonly durable: typeof Event.DurableEnvelope
        readonly data: D["data"]
      }
    >
  : Schema.Struct<Envelope & { readonly type: Schema.Literal<D["type"]>; readonly data: D["data"] }>

const envelope = { eventId: Event.ID, createdAt: Schema.Int, machine: Schema.optional(MachineName) }

const wire = (definition: Event.Definition) =>
  Schema.Struct({
    ...envelope,
    type: Schema.Literal(definition.type),
    ...(definition.durable !== undefined && { durable: Event.DurableEnvelope }),
    data: definition.data,
  })

function union<const Ds extends ReadonlyArray<Event.Definition>>(
  definitions: Ds,
): Schema.Union<{ readonly [K in keyof Ds]: Wire<Ds[K]> }>
function union(definitions: ReadonlyArray<Event.Definition>): Schema.Top {
  return Schema.Union(definitions.map(wire))
}

export const Item = union(Definitions)

export type Item = typeof Item.Type

export type ItemOf<T extends Item["type"]> = Extract<Item, { readonly type: T }>

export type ViewType = (typeof ViewEvents)[number]["type"]

export type Change = { readonly [T in ViewType]: { readonly type: T; readonly data: ItemOf<T>["data"] } }[ViewType]
