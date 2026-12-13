import { Schema, Struct } from "effect"

import { PublicEvents } from "./durable-event-manifest.ts"
import { Event } from "./event.ts"
import { MachineName } from "./id.ts"
import { Issue } from "./issue.ts"
import { Machine } from "./machine.ts"
import { Project } from "./project.ts"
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
  Machine.Event.Updated,
  HarnessEvent.Updated,
  Issue.Event.Updated,
)

export const Definitions = Event.inventory(...ViewEvents, ...PublicEvents)

const machine = Schema.optional(MachineName)

const withMachine = <const Fields extends Schema.Struct.Fields>(fact: Schema.Struct<Fields>) =>
  fact.mapFields(Struct.assign({ machine }))

type Exposed<D extends Event.DurableDefinition> = ReturnType<typeof Event.expose<D["type"], D["data"]>>

type EphemeralWire<D extends Event.EphemeralDefinition> = Schema.Struct<{
  readonly eventId: typeof Event.ID
  readonly createdAt: typeof Schema.Int
  readonly machine: typeof machine
  readonly type: Schema.Literal<D["type"]>
  readonly data: D["data"]
}>

type Wire<D extends Event.Definition> = D extends Event.DurableDefinition
  ? ReturnType<typeof withMachine<Exposed<D>["fields"]>>
  : D extends Event.EphemeralDefinition
    ? EphemeralWire<D>
    : never

function wire<const D extends Event.DurableDefinition>(
  definition: D,
): ReturnType<typeof withMachine<Exposed<D>["fields"]>>
function wire<const D extends Event.EphemeralDefinition>(definition: D): EphemeralWire<D>
function wire(definition: Event.Definition): Schema.Top {
  if (definition.durability !== "durable")
    return Schema.Struct({
      eventId: Event.ID,
      createdAt: Schema.Int,
      machine,
      type: Schema.Literal(definition.type),
      data: definition.data,
    })

  return withMachine(Event.expose(definition))
}

function union<const Ds extends ReadonlyArray<Event.Definition>>(
  definitions: Ds,
): Schema.Union<{ readonly [K in keyof Ds]: Wire<Ds[K] & Event.Definition> }>
function union(definitions: ReadonlyArray<Event.Definition>): Schema.Top {
  return Schema.Union(definitions.map(wire))
}

export const Item = union(Definitions)

export type Item = typeof Item.Type

export type ItemOf<T extends Item["type"]> = Extract<Item, { readonly type: T }>

export type ViewType = (typeof ViewEvents)[number]["type"]

export const Types = Schema.Literals(Definitions.map((definition) => definition.type))

export type Change = { readonly [T in ViewType]: { readonly type: T; readonly data: ItemOf<T>["data"] } }[ViewType]

export const stamped = (change: Change, eventId: string, createdAt: number): Item => ({ ...change, eventId, createdAt })

export const onMachine = (item: Item, machine: MachineName, session?: Session.Info): Item => {
  switch (item.type) {
    case "project.updated":
      return { ...item, machine, data: { project: { ...item.data.project, machine } } }
    case "session.updated":
      return { ...item, machine, data: { session: session ?? { ...item.data.session, machine } } }
    case "session.status":
      return { ...item, machine, data: { status: { ...item.data.status, machine } } }
    default:
      return { ...item, machine }
  }
}
