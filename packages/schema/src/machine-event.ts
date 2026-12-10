import { Schema } from "effect"

import { SessionActor, Event, PositiveInt, StoredUntaggedSessionActor } from "./event.ts"

export * as MachineEvent from "./machine-event.ts"

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const machineOptions = { durable: { aggregate: "name", version: 2 } } as const
const remoteOptions = { durable: { aggregate: "machineId", version: 2 } } as const

const added = { name: Text, target: Text, machineId: Text }

export const Added = Event.durable({
  type: "machine.added",
  ...machineOptions,
  schema: added,
  previous: [{ version: 1, schema: Schema.Struct(added).pipe(Schema.encodeKeys({ machineId: "remote" })) }],
})

export type Added = Event.Payload<typeof Added>

export const Removed = Event.durable({
  type: "machine.removed",
  durable: { aggregate: "name", version: 1 },
  schema: { name: Text },
})

export type Removed = Event.Payload<typeof Removed>

export const Connected = Event.durable({
  type: "machine.connected",
  durable: { aggregate: "name", version: 1 },
  schema: { name: Text },
})

export type Connected = Event.Payload<typeof Connected>

const remoteSeen = { machineId: Text, name: Text, callsMe: optional(Text) }

export const RemoteSeen = Event.durable({
  type: "remote.seen",
  ...remoteOptions,
  schema: remoteSeen,
  previous: [{ version: 1, schema: Schema.Struct(remoteSeen).pipe(Schema.encodeKeys({ machineId: "remoteId" })) }],
})

export type RemoteSeen = Event.Payload<typeof RemoteSeen>

const outboxQueued = {
  machineId: Text,
  itemId: Text,
  sessionId: Text,
  recipientSessionId: optional(Text),
  type: optional(Schema.Literals(["send", "notice"])),
  text: Schema.String,
  actor: optional(SessionActor),
  executionId: optional(PositiveInt),
}

export const OutboxQueued = Event.durable({
  type: "remote.outbox.queued",
  durable: { aggregate: "machineId", version: 3 },
  schema: outboxQueued,
  previous: [
    {
      version: 1,
      schema: Schema.Struct({ ...outboxQueued, actor: optional(StoredUntaggedSessionActor) }).pipe(
        Schema.encodeKeys({
          machineId: "remoteId",
          itemId: "id",
          sessionId: "session",
          recipientSessionId: "recipient",
          type: "kind",
          text: "content",
          executionId: "execution",
          actor: "from",
        }),
      ),
    },
    {
      version: 2,
      schema: Schema.Struct(outboxQueued).pipe(
        Schema.encodeKeys({
          machineId: "remoteId",
          itemId: "id",
          sessionId: "session",
          recipientSessionId: "recipient",
          type: "kind",
          text: "content",
          executionId: "execution",
        }),
      ),
    },
  ],
})

export type OutboxQueued = Event.Payload<typeof OutboxQueued>

const outboxAcked = { machineId: Text, itemIds: Schema.NonEmptyArray(Text) }

export const OutboxAcked = Event.durable({
  type: "remote.outbox.acked",
  ...remoteOptions,
  schema: outboxAcked,
  previous: [
    {
      version: 1,
      schema: Schema.Struct(outboxAcked).pipe(Schema.encodeKeys({ machineId: "remoteId", itemIds: "ids" })),
    },
  ],
})

export type OutboxAcked = Event.Payload<typeof OutboxAcked>

export const Public = Event.inventory(Added, Removed)

export const Internal = Event.inventory(Connected, RemoteSeen, OutboxQueued, OutboxAcked)
