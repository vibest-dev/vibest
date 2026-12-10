import { Schema } from "effect"

import { SessionActor, Event, PositiveInt, StoredUntaggedSessionActor } from "./event.ts"

export * as MachineEvent from "./machine-event.ts"

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const machineOptions = { durable: { aggregate: "name", version: 1 } } as const
const remoteOptions = { durable: { aggregate: "remoteId", version: 1 } } as const

export const Added = Event.durable({
  type: "machine.added",
  ...machineOptions,
  schema: {
    name: Text,
    target: Text,
    remote: Text,
  },
})

export type Added = Event.Payload<typeof Added>

export const Removed = Event.durable({
  type: "machine.removed",
  ...machineOptions,
  schema: {
    name: Text,
  },
})

export type Removed = Event.Payload<typeof Removed>

export const Connected = Event.durable({
  type: "machine.connected",
  ...machineOptions,
  schema: {
    name: Text,
  },
})

export type Connected = Event.Payload<typeof Connected>

export const RemoteSeen = Event.durable({
  type: "remote.seen",
  ...remoteOptions,
  schema: {
    remoteId: Text,
    name: Text,
    callsMe: optional(Text),
  },
})

export type RemoteSeen = Event.Payload<typeof RemoteSeen>

const outboxQueued = {
  remoteId: Text,
  id: Text,
  session: Text,
  recipient: optional(Text),
  kind: optional(Schema.Literals(["send", "notice"])),
  content: Schema.String,
  actor: optional(SessionActor),
  execution: optional(PositiveInt),
}

export const OutboxQueued = Event.durable({
  type: "remote.outbox.queued",
  durable: { aggregate: "remoteId", version: 2 },
  schema: outboxQueued,
  previous: [
    {
      version: 1,
      schema: Schema.Struct({ ...outboxQueued, actor: optional(StoredUntaggedSessionActor) }).pipe(
        Schema.encodeKeys({ actor: "from" }),
      ),
    },
  ],
})

export type OutboxQueued = Event.Payload<typeof OutboxQueued>

export const OutboxAcked = Event.durable({
  type: "remote.outbox.acked",
  ...remoteOptions,
  schema: {
    remoteId: Text,
    ids: Schema.NonEmptyArray(Text),
  },
})

export type OutboxAcked = Event.Payload<typeof OutboxAcked>

export const Public = Event.inventory(Added, Removed)

export const Internal = Event.inventory(Connected, RemoteSeen, OutboxQueued, OutboxAcked)
