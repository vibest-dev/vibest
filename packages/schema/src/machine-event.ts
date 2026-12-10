import { Schema, SchemaTransformation } from "effect"

import { SessionActor, Event, PositiveInt, StoredUntaggedSessionActor } from "./event.ts"

export * as MachineEvent from "./machine-event.ts"

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const options = { durable: { aggregate: "machineId", version: 2 } } as const

const added = { machineId: Text, name: Text, target: Text }

export const Added = Event.durable({
  type: "machine.added",
  ...options,
  schema: added,
  previous: [{ version: 1, schema: Schema.Struct(added).pipe(Schema.encodeKeys({ machineId: "remote" })) }],
})

export type Added = Event.Payload<typeof Added>

const named = { machineId: Schema.String, name: Text }

const NamedOnly = Schema.Struct({ name: Text }).pipe(
  Schema.decodeTo(
    Schema.Struct(named),
    SchemaTransformation.transform({
      decode: ({ name }) => ({ machineId: "", name }),
      encode: ({ name }) => ({ name }),
    }),
  ),
)

const removed = named

export const Removed = Event.durable({
  type: "machine.removed",
  ...options,
  schema: removed,
  previous: [{ version: 1, schema: NamedOnly }],
})

export type Removed = Event.Payload<typeof Removed>

const connected = named

export const Connected = Event.durable({
  type: "machine.connected",
  ...options,
  schema: connected,
  previous: [{ version: 1, schema: NamedOnly }],
})

export type Connected = Event.Payload<typeof Connected>

const remoteSeen = { machineId: Text, name: Text, callsMe: optional(Text) }

export const RemoteSeen = Event.durable({
  type: "remote.seen",
  ...options,
  schema: remoteSeen,
  previous: [{ version: 1, schema: Schema.Struct(remoteSeen).pipe(Schema.encodeKeys({ machineId: "remoteId" })) }],
})

export type RemoteSeen = Event.Payload<typeof RemoteSeen>

const outboxQueued = {
  machineId: Text,
  id: Text,
  sessionId: Text,
  recipient: optional(Text),
  type: optional(Schema.Literals(["send", "notice"])),
  content: Schema.String,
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
          sessionId: "session",
          type: "kind",
          executionId: "execution",
          actor: "from",
        }),
      ),
    },
    {
      version: 2,
      schema: Schema.Struct(outboxQueued).pipe(
        Schema.encodeKeys({ machineId: "remoteId", sessionId: "session", type: "kind", executionId: "execution" }),
      ),
    },
  ],
})

export type OutboxQueued = Event.Payload<typeof OutboxQueued>

const outboxAcked = { machineId: Text, ids: Schema.NonEmptyArray(Text) }

export const OutboxAcked = Event.durable({
  type: "remote.outbox.acked",
  ...options,
  schema: outboxAcked,
  previous: [{ version: 1, schema: Schema.Struct(outboxAcked).pipe(Schema.encodeKeys({ machineId: "remoteId" })) }],
})

export type OutboxAcked = Event.Payload<typeof OutboxAcked>

export const Public = Event.inventory(Added, Removed)

export const Internal = Event.inventory(Connected, RemoteSeen, OutboxQueued, OutboxAcked)
