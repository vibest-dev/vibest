import { Schema, SchemaTransformation } from "effect"

import { Address, Id, Name, SshTarget } from "./environment.ts"
import { HistoricalSessionActor, SessionActor, Event, PositiveInt, StoredUntaggedSessionActor } from "./event.ts"
import { ID, RequestId } from "./id.ts"
import { Id as SessionId } from "./session-id.ts"

export * as EnvironmentEvent from "./environment-event.ts"

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const remoteOptions = { durable: { aggregate: "machineId", version: 2 } } as const

const added = { name: Text, target: SshTarget, machineId: Text }

const storedAdded = Schema.Struct({ name: Text, target: Text, machineId: Text })

const sshDestination = SchemaTransformation.transform({
  decode: ({ target, ...rest }: typeof storedAdded.Type) => ({
    ...rest,
    target: { type: "ssh" as const, destination: target },
  }),
  encode: ({ target, ...rest }: Schema.Struct<typeof added>["Type"]) => ({ ...rest, target: target.destination }),
})

export const HistoricalAdded = Event.durable({
  type: "machine.added",
  durable: { aggregate: "name", version: 3 },
  schema: added,
  previous: [
    {
      version: 1,
      schema: storedAdded.pipe(
        Schema.encodeKeys({ machineId: "remote" }),
        Schema.decodeTo(Schema.Struct(added), sshDestination),
      ),
    },
    { version: 2, schema: storedAdded.pipe(Schema.decodeTo(Schema.Struct(added), sshDestination)) },
  ],
})

export const HistoricalRemoved = Event.durable({
  type: "machine.removed",
  durable: { aggregate: "name", version: 1 },
  schema: { name: Text },
})

export const HistoricalConnected = Event.durable({
  type: "machine.connected",
  durable: { aggregate: "name", version: 1 },
  schema: { name: Text },
})

const remoteSeen = { machineId: Text, name: Text, callsMe: optional(Text) }

export const HistoricalRemoteSeen = Event.durable({
  type: "remote.seen",
  ...remoteOptions,
  schema: remoteSeen,
  previous: [{ version: 1, schema: Schema.Struct(remoteSeen).pipe(Schema.encodeKeys({ machineId: "remoteId" })) }],
})

const outboxQueued = {
  machineId: Text,
  itemId: Text,
  sessionId: Text,
  recipientSessionId: optional(Text),
  type: optional(Schema.Literals(["send", "notice"])),
  text: Schema.String,
  actor: optional(HistoricalSessionActor),
  executionId: optional(PositiveInt),
}

export const HistoricalOutboxQueued = Event.durable({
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

const outboxAcked = { machineId: Text, itemIds: Schema.NonEmptyArray(Text) }

export const HistoricalOutboxAcked = Event.durable({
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

export const Historical = Event.inventory(
  HistoricalAdded,
  HistoricalRemoved,
  HistoricalConnected,
  HistoricalRemoteSeen,
  HistoricalOutboxQueued,
  HistoricalOutboxAcked,
)

const current = { durable: { aggregate: "environmentId", version: 1 } } as const
const remote = { durable: { aggregate: "environmentId", version: 3 } } as const
const owner = { environmentId: Id }

export const Added = Event.durable({
  type: "environment.added",
  ...current,
  schema: { ...owner, name: Name, target: Address },
})

export type Added = Event.Payload<typeof Added>

export const Removed = Event.durable({ type: "environment.removed", ...current, schema: owner })

export type Removed = Event.Payload<typeof Removed>

export const Connected = Event.durable({ type: "environment.connected", ...current, schema: owner })

export type Connected = Event.Payload<typeof Connected>

export const GuestAdded = Event.durable({
  type: "guest.added",
  ...current,
  schema: { ...owner, publicKey: Text, name: Text },
})

export type GuestAdded = Event.Payload<typeof GuestAdded>

export const GuestRemoved = Event.durable({ type: "guest.removed", ...current, schema: owner })

export type GuestRemoved = Event.Payload<typeof GuestRemoved>

const device = { durable: { aggregate: "deviceId", version: 1 } } as const
const ofDevice = { deviceId: Id }

export const DeviceAdded = Event.durable({
  type: "device.added",
  ...device,
  schema: { ...ofDevice, publicKey: Text, name: Text },
})

export type DeviceAdded = Event.Payload<typeof DeviceAdded>

export const DeviceUsed = Event.durable({ type: "device.used", ...device, schema: ofDevice })

export type DeviceUsed = Event.Payload<typeof DeviceUsed>

export const DeviceRemoved = Event.durable({ type: "device.removed", ...device, schema: ofDevice })

export type DeviceRemoved = Event.Payload<typeof DeviceRemoved>

export const DevicePushSet = Event.durable({
  type: "device.push.set",
  ...device,
  schema: { ...ofDevice, type: Schema.Literal("apns"), token: Text, publicKey: Text },
})

export type DevicePushSet = Event.Payload<typeof DevicePushSet>

export const DevicePushRemoved = Event.durable({ type: "device.push.removed", ...device, schema: ofDevice })

export type DevicePushRemoved = Event.Payload<typeof DevicePushRemoved>

export const RemoteSeen = Event.durable({
  type: "remote.seen",
  ...remote,
  schema: { ...owner, name: Text, callsMe: optional(Text) },
})

export type RemoteSeen = Event.Payload<typeof RemoteSeen>

export const OutboxQueued = Event.durable({
  type: "remote.outbox.queued",
  durable: { aggregate: "environmentId", version: 4 },
  schema: {
    ...owner,
    itemId: Schema.String.check(Schema.isPattern(ID)),
    sessionId: SessionId,
    recipientSessionId: SessionId,
    requestId: optional(RequestId),
    type: Schema.Literals(["send", "notice"]),
    text: Schema.String,
    actor: optional(SessionActor),
    executionId: optional(PositiveInt),
  },
})

export type OutboxQueued = Event.Payload<typeof OutboxQueued>

export const OutboxAcked = Event.durable({
  type: "remote.outbox.acked",
  ...remote,
  schema: { ...owner, itemIds: Schema.NonEmptyArray(Text) },
})

export type OutboxAcked = Event.Payload<typeof OutboxAcked>

export const Durable = Event.inventory(Added, Removed)

export const Public = Event.inventory(Event.omit(Added, ["target"]), Removed)

export const Internal = Event.inventory(
  Connected,
  GuestAdded,
  GuestRemoved,
  DeviceAdded,
  DeviceUsed,
  DeviceRemoved,
  DevicePushSet,
  DevicePushRemoved,
  RemoteSeen,
  OutboxQueued,
  OutboxAcked,
)
