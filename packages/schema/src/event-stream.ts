import { Schema } from "effect"

import { Attention } from "./attention.ts"
import { Automation } from "./automation.ts"
import { type PublicDurableEvent, PublicEvents } from "./durable-event-manifest.ts"
import { Environment } from "./environment.ts"
import { Event } from "./event.ts"
import { Issue } from "./issue.ts"
import { Project } from "./project.ts"
import { Runtime } from "./runtime.ts"
import { Server } from "./server.ts"
import { HarnessEvent, Session } from "./session.ts"

export * as EventStream from "./event-stream.ts"

export const ViewEvents = Event.inventory(
  Server.Event.Connected,
  Project.Event.Updated,
  Project.Event.Removed,
  Session.Event.Updated,
  Session.Event.Removed,
  Session.Event.Status,
  Session.Event.TranscriptChanged,
  Session.Event.RequestChanged,
  Session.Event.ChatChanged,
  Environment.Event.Updated,
  Runtime.Event.Status,
  HarnessEvent.Updated,
  Issue.Event.Updated,
  Attention.Event.Updated,
  Automation.Event.Updated,
  Automation.Event.Removed,
)

export const Definitions = Event.inventory(...ViewEvents, ...PublicEvents)

const source = { environmentId: Environment.Id }

type Exposed<D extends Event.DurableDefinition> = ReturnType<typeof Event.expose<D["type"], D["data"], typeof source>>

type EphemeralWire<D extends Event.EphemeralDefinition> = Schema.Struct<{
  readonly eventId: typeof Event.ID
  readonly createdAt: typeof Schema.Int
  readonly environmentId: typeof Environment.Id
  readonly type: Schema.Literal<D["type"]>
  readonly data: D["data"]
}>

type Wire<D extends Event.Definition> = D extends Event.DurableDefinition
  ? Exposed<D>
  : D extends Event.EphemeralDefinition
    ? EphemeralWire<D>
    : never

function wire<const D extends Event.DurableDefinition>(definition: D): Exposed<D>
function wire<const D extends Event.EphemeralDefinition>(definition: D): EphemeralWire<D>
function wire(definition: Event.Definition): Schema.Top {
  if (definition.durability !== "durable")
    return Schema.Struct({
      eventId: Event.ID,
      createdAt: Schema.Int,
      ...source,
      type: Schema.Literal(definition.type),
      data: definition.data,
    })

  return Event.expose(definition, source)
}

function union<const Ds extends ReadonlyArray<Event.Definition>>(
  definitions: Ds,
): Schema.Union<{ readonly [K in keyof Ds]: Wire<Ds[K] & Event.Definition> }>
function union(definitions: ReadonlyArray<Event.Definition>): Schema.Top {
  return Schema.Union(definitions.map(wire))
}

export const Item = union(Definitions)

export type Item = typeof Item.Type

export const Unread = Schema.Json

export type ItemOf<T extends Item["type"]> = Extract<Item, { readonly type: T }>

export type ViewType = (typeof ViewEvents)[number]["type"]

export const Types = Schema.Literals(Definitions.map((definition) => definition.type))

export const SubscribeQuery = Schema.Struct({
  types: Schema.optional(Schema.ArrayEnsure(Types)).annotate({
    description: "Only send events of these types, plus the first server.connected. When omitted, all events are sent.",
  }),
}).annotate({ identifier: "EventSubscribeQuery" })

export type Change = { readonly [T in ViewType]: { readonly type: T; readonly data: ItemOf<T>["data"] } }[ViewType]

export const stamped = (change: Change, eventId: string, createdAt: number, environmentId: Environment.Id): Item => ({
  ...change,
  eventId,
  createdAt,
  environmentId,
})

export const fact = (event: PublicDurableEvent, environmentId: Environment.Id): Item => ({ ...event, environmentId })

export const onEnvironment = (item: Item, environmentId: Environment.Id, session?: Session.Info): Item => {
  switch (item.type) {
    case "project.updated":
      return { ...item, environmentId, data: { project: { ...item.data.project, environmentId } } }
    case "session.updated":
      return { ...item, environmentId, data: { session: session ?? { ...item.data.session, environmentId } } }
    case "session.status":
      return { ...item, environmentId, data: { status: { ...item.data.status, environmentId } } }
    default:
      return { ...item, environmentId }
  }
}
