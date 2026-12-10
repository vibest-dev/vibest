import { Event } from "@vibest/schema/event"
import { MachineName } from "@vibest/schema/id"
import { ListedMachine, MachineKind } from "@vibest/schema/machine"
import { Project } from "@vibest/schema/project"
import { HarnessInfo, Session } from "@vibest/schema/session"
import { SessionRef } from "@vibest/schema/terminal"
import { Schema, SchemaTransformation } from "effect"

export const BooleanFromQuery = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (s) => s === "true",
      encode: (b) => (b ? "true" : "false"),
    }),
  ),
)

export const IntFromQuery = Schema.FiniteFromString.check(Schema.isInt())

export const NonNegativeIntFromQuery = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))

export const SessionEdge = Schema.Struct({
  from: SessionRef,
  to: SessionRef,
})

export type SessionEdge = typeof SessionEdge.Type

export const WatchEvent = Schema.Union([
  Schema.Struct({
    type: Schema.tag("snapshot"),
    projects: Schema.Array(Project.Info),
    sessions: Schema.Array(Session.Info),
    statuses: Schema.Array(Session.Status),
    machines: Schema.Array(ListedMachine),
    machineKind: Schema.optional(MachineKind),
  }),
  Project.Event.Updated,
  Project.Event.Removed,
  Schema.Struct({ type: Schema.tag("session.updated"), ...Session.Event.Updated.data.fields }),
  Schema.Struct({
    type: Schema.tag("session.removed"),
    ...Session.Event.Removed.data.fields,
    machine: Schema.optional(MachineName),
  }),
  Schema.Struct({ type: Schema.tag("session.status"), ...Session.Event.Status.data.fields }),
  Schema.Struct({ type: Schema.tag("machine.updated"), machine: ListedMachine }),
  Schema.Struct({ type: Schema.tag("machine.removed"), machine: MachineName }),
  Schema.Struct({ type: Schema.tag("harness.updated"), harness: HarnessInfo, machine: Schema.optional(MachineName) }),
]).pipe(Schema.toTaggedUnion("type"))

export type WatchEvent = typeof WatchEvent.Type

export const StoredEvent = Schema.Struct({
  eventId: Event.ID,
  type: Schema.String,
  createdAt: Schema.Int,
  durable: Event.DurableEnvelope,
  data: Schema.Unknown,
})

export type StoredEvent = typeof StoredEvent.Type
