import { Schema, SchemaTransformation, Struct } from "effect"

import { generatedId } from "./id.ts"
import { Ref } from "./session-id.ts"

export * as Event from "./event.ts"

export const ID = Schema.String.check(Schema.isPattern(generatedId("evt")))

export type ID = typeof ID.Type

export const Seq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))

export type Seq = typeof Seq.Type

export const Version = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))

export type Version = typeof Version.Type

export const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))

export const DurableEnvelope = Schema.Struct({
  aggregateId: Schema.NonEmptyString,
  seq: Seq,
  version: Version,
})

export type DurableEnvelope = typeof DurableEnvelope.Type

export const Stored = Schema.Struct({
  eventId: ID,
  type: Schema.String,
  createdAt: Schema.Int,
  durable: DurableEnvelope,
  data: Schema.Unknown,
}).annotate({ identifier: "StoredEvent" })

export type Stored = typeof Stored.Type

export interface DurableMeta<Aggregate extends string = string, V extends number = number> {
  readonly aggregate: Aggregate
  readonly version: V
}

export interface Previous<T = unknown> {
  readonly version: number
  readonly type?: string
  readonly schema: Schema.Decoder<T>
}

export type DurableDefinition<
  Type extends string = string,
  DataSchema extends Schema.Top = Schema.Top,
  Aggregate extends string = string,
  V extends number = number,
> = Schema.Top & {
  readonly type: Type
  readonly durability: "durable"
  readonly durable: DurableMeta<Aggregate, V>
  readonly data: DataSchema
  readonly previous: ReadonlyArray<Previous<DataSchema["Type"]>>
}

export type EphemeralDefinition<
  Type extends string = string,
  DataSchema extends Schema.Top = Schema.Top,
> = Schema.Top & {
  readonly type: Type
  readonly durability: "ephemeral"
  readonly durable: undefined
  readonly data: DataSchema
}

export type Definition<Type extends string = string, DataSchema extends Schema.Top = Schema.Top> =
  | DurableDefinition<Type, DataSchema>
  | EphemeralDefinition<Type, DataSchema>

export type Data<D extends Definition> = D["data"]["Type"]

export type Payload<D extends Definition = Definition> = D extends DurableDefinition
  ? {
      readonly id: ID
      readonly type: D["type"]
      readonly created: number
      readonly durable: DurableEnvelope
      readonly data: Data<D>
    }
  : {
      readonly id: ID
      readonly type: D["type"]
      readonly created: number
      readonly data: Data<D>
    }

export class InvalidDurableEvent extends Schema.TaggedError<InvalidDurableEvent>()("InvalidDurableEvent", {
  aggregateId: Schema.optional(Schema.String),
  seq: Schema.optional(Schema.Number),
  type: Schema.String,
  message: Schema.String,
}) {}

const definition = <
  const Type extends string,
  const Aggregate extends string,
  const V extends number,
  Data extends Schema.Top,
>(
  type: Type,
  meta: DurableMeta<Aggregate, V>,
  data: Data,
  previous: ReadonlyArray<Previous<Data["Type"]>>,
) => {
  const envelope = Schema.Struct({
    aggregateId: Schema.NonEmptyString,
    seq: Seq,
    version: Schema.Literal(meta.version),
  })

  const schema = Schema.Struct({
    id: ID,
    type: Schema.Literal(type),
    created: Schema.Int,
    durable: envelope,
    data,
  })

  return Object.assign(schema, { type, durability: "durable" as const, durable: meta, data, previous })
}

export const durable = <
  const Type extends string,
  const Fields extends Schema.Struct.Fields,
  const Aggregate extends keyof Fields & string,
  const V extends number,
  Data extends Schema.Top = Schema.Struct<Fields>,
>(input: {
  readonly type: Type
  readonly durable: DurableMeta<Aggregate, V>
  readonly schema: Fields
  readonly data?: Data
  readonly previous?: ReadonlyArray<Previous<Schema.Struct<Fields>["Type"]>>
}) => definition(input.type, input.durable, input.data ?? Schema.Struct(input.schema), input.previous ?? [])

export const omit = <
  const Type extends string,
  const Fields extends Schema.Struct.Fields,
  const Aggregate extends string,
  const V extends number,
  const Keys extends ReadonlyArray<Exclude<keyof Fields, Aggregate>>,
>(
  stored: { readonly type: Type; readonly durable: DurableMeta<Aggregate, V>; readonly data: Schema.Struct<Fields> },
  keys: Keys,
) => definition(stored.type, stored.durable, stored.data.mapFields(Struct.omit(keys)), [])

export const expose = <const Type extends string, Data extends Schema.Top, const Extra extends Schema.Struct.Fields>(
  definition: {
    readonly type: Type
    readonly data: Data
  },
  extra: Extra,
) =>
  Schema.Struct({
    eventId: ID,
    createdAt: Schema.Int,
    ...extra,
    type: Schema.Literal(definition.type),
    durable: DurableEnvelope,
    data: definition.data,
  })

export const ephemeral = <const Type extends string, const Fields extends Schema.Struct.Fields>(input: {
  readonly type: Type
  readonly schema: Fields
}) => {
  const data = Schema.Struct(input.schema)

  const schema = Schema.Struct({
    id: ID,
    type: Schema.Literal(input.type),
    created: Schema.Int,
    data,
  })

  return Object.assign(schema, {
    type: input.type,
    durability: "ephemeral" as const,
    durable: undefined,
    data,
  })
}

export const inventory = <const Definitions extends ReadonlyArray<Definition>>(...definitions: Definitions) =>
  Object.freeze(definitions)

export const versionedType = (type: string, version: number) => `${type}.${version}`

const readonlyMap = <Key, Value>(map: Map<Key, Value>): ReadonlyMap<Key, Value> => {
  const result: ReadonlyMap<Key, Value> = Object.freeze({
    get size() {
      return map.size
    },
    entries: () => map.entries(),
    forEach: (callback: (value: Value, key: Key, map: ReadonlyMap<Key, Value>) => void) =>
      map.forEach((value, key) => callback(value, key, result)),
    get: (key: Key) => map.get(key),
    has: (key: Key) => map.has(key),
    keys: () => map.keys(),
    values: () => map.values(),
    [Symbol.iterator]: () => map[Symbol.iterator](),
  })

  return result
}

export const latest = (definitions: ReadonlyArray<Definition>): ReadonlyMap<string, Definition> => {
  const map = new Map<string, Definition>()

  for (const definition of definitions) {
    const existing = map.get(definition.type)

    if (existing === undefined) {
      map.set(definition.type, definition)
      continue
    }

    if (definition.durable && existing.durable && definition.durable.version !== existing.durable.version) {
      if (definition.durable.version > existing.durable.version) map.set(definition.type, definition)
      continue
    }

    if (definition !== existing) throw new Error(`Duplicate latest event definition for ${definition.type}`)
  }

  return readonlyMap(map)
}

const isDurable = <D extends Definition>(definition: D): definition is Extract<D, DurableDefinition> =>
  definition.durability === "durable"

export const durableMap = <const D extends Definition>(
  definitions: ReadonlyArray<D>,
): ReadonlyMap<string, Extract<D, DurableDefinition>> => {
  const map = new Map<string, Extract<D, DurableDefinition>>()

  for (const definition of definitions) {
    if (!isDurable(definition)) continue
    const { version } = definition.durable

    const keys = [
      versionedType(definition.type, version),
      ...definition.previous.map((previous) => versionedType(previous.type ?? definition.type, previous.version)),
    ]

    for (const key of keys) {
      if (map.has(key)) throw new Error(`Duplicate durable event definition for ${key}`)
      map.set(key, definition)
    }
  }

  return readonlyMap(map)
}

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const SessionFields = {
  agent: optional(Schema.String),
  title: optional(Schema.String),
  machine: optional(Schema.String),
}

const sessionActorFields = {
  type: Schema.Literal("session"),
  sessionId: Schema.String,
  ...SessionFields,
}

export const HistoricalSessionActor = Schema.Struct(sessionActorFields)

export const SessionActor = Schema.Struct({
  type: Schema.Literal("session"),
  ...Ref.fields,
  agent: optional(Schema.String),
  title: optional(Schema.String),
})

export type SessionActor = typeof SessionActor.Type

export const PluginActor = Schema.Struct({ type: Schema.Literal("plugin"), plugin: Text })

export const UserActor = Schema.Struct({
  type: Schema.Literal("user"),
  harness: optional(Text),
  harnessSessionId: optional(Text),
  app: optional(Text),
  appSessionId: optional(Text),
})

export type UserActor = typeof UserActor.Type

export type Declared = Omit<UserActor, "type">

export const VibestActor = Schema.Struct({ type: Schema.Literal("vibest") })

export const Actor = Schema.Union([SessionActor, PluginActor, VibestActor, UserActor])

export type Actor = typeof Actor.Type

export const HistoricalActor = Schema.Union([HistoricalSessionActor, PluginActor, VibestActor, UserActor])

const AgentType = Schema.Literal("agent").pipe(
  Schema.decodeTo(
    Schema.Literal("session"),
    SchemaTransformation.transform({ decode: (): "session" => "session", encode: (): "agent" => "agent" }),
  ),
)

export const StoredSessionActor = Schema.Struct({ ...sessionActorFields, type: AgentType }).pipe(
  Schema.encodeKeys({ sessionId: "session" }),
)

export const StoredActor = Schema.Union([StoredSessionActor, PluginActor, VibestActor, UserActor])

export const StoredUntaggedSessionActor = Schema.Struct({ sessionId: Schema.String, ...SessionFields }).pipe(
  Schema.encodeKeys({ sessionId: "session" }),
  Schema.decodeTo(
    HistoricalSessionActor,
    SchemaTransformation.transform({
      decode: (actor) => ({ type: "session" as const, ...actor }),
      encode: Struct.omit(["type"]),
    }),
  ),
)

export const ProcessEndReason = Schema.Literals([
  "exited",
  "restart",
  "handoff",
  "archived",
  "launch_failed",
  "superseded",
  "stopped",
])

export type ProcessEndReason = typeof ProcessEndReason.Type

export const ExecutionOutcome = Schema.Literals(["succeeded", "failed", "interrupted", "lost", "not_started"])

export type ExecutionOutcome = typeof ExecutionOutcome.Type

export const ExecutionObservation = Schema.Literals(["lost", "not_started"])

export type ExecutionObservation = typeof ExecutionObservation.Type

export const ExecutionFailure = Schema.Struct({
  message: Text,
  kind: optional(Schema.Literal("limit")),
  resetAt: optional(Schema.Number),
})

export type ExecutionFailure = typeof ExecutionFailure.Type
