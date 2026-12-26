import { Effect, Schema } from "effect"

import { EnvironmentEvent } from "./environment-event.ts"
import { Event, InvalidDurableEvent } from "./event.ts"
import { ProcessEvent } from "./process-event.ts"
import { ProjectEvent } from "./project-event.ts"
import { SessionEvent } from "./session-event.ts"

export * as DurableEventManifest from "./durable-event-manifest.ts"

export const PublicEvents = Event.inventory(...ProjectEvent.Public, ...SessionEvent.Public, ...EnvironmentEvent.Public)

export const AllDurableDefinitions = Event.inventory(
  ...ProjectEvent.Public,
  ...ProjectEvent.Internal,
  ...SessionEvent.Durable,
  ...ProcessEvent.Internal,
  ...EnvironmentEvent.Durable,
  ...EnvironmentEvent.Internal,
)

const Historical = Event.inventory(
  ...SessionEvent.Historical,
  ...ProjectEvent.Historical,
  ProcessEvent.HistoricalEnded,
  ...EnvironmentEvent.Historical,
)

export const DurableEvents = Event.durableMap([...AllDurableDefinitions, ...Historical])
const historical = Event.durableMap(Historical)

export type ReadDefinition = AnyDurableDefinition | (typeof Historical)[number]

export type ReadEvent = Event.Payload<ReadDefinition>

export const isCurrent = (event: ReadEvent): event is DurableEvent =>
  !historical.has(Event.versionedType(event.type, event.durable.version))

export type PublicDurableDefinition = (typeof PublicEvents)[number]

export type PublicEventType = PublicDurableDefinition["type"]

type PublicFact<D extends Event.DurableDefinition> = ReturnType<typeof Event.expose<D["type"], D["data"], {}>>

export type PublicDurableEvent = {
  readonly [D in PublicDurableDefinition as D["type"]]: PublicFact<D>["Type"]
}[PublicEventType]

export type PublicEventOf<T extends PublicEventType> = Extract<PublicDurableEvent, { readonly type: T }>

export type AnyDurableDefinition = (typeof AllDurableDefinitions)[number]

export type DurableEventType = AnyDurableDefinition["type"]

export type DurableEvent = {
  readonly [D in AnyDurableDefinition as D["type"]]: Event.Payload<D>
}[DurableEventType]

export type DurableEventOf<T extends DurableEventType> = Extract<DurableEvent, { readonly type: T }>

const publicDefinitions: ReadonlyMap<string, PublicDurableDefinition> = new Map(
  PublicEvents.map((definition) => [definition.type, definition]),
)

export const PublicEventTypes: ReadonlySet<string> = new Set(publicDefinitions.keys())

export const isPublicEventType = (type: string): type is PublicEventType => publicDefinitions.has(type)

type PublicInput = {
  readonly eventId: Event.ID
  readonly createdAt: number
  readonly type: PublicEventType
  readonly durable: Event.DurableEnvelope
  readonly data: ReadEvent["data"]
}

type PublicDecoder = (input: PublicInput) => PublicDurableEvent

const publicDecoders = new Map<string, PublicDecoder>()

function compilePublicDecoder(definition: PublicDurableDefinition): PublicDecoder
function compilePublicDecoder(definition: Event.DurableDefinition): (input: PublicInput) => Event.Stored {
  return Schema.decodeUnknownSync(Schema.toType(Event.expose(definition, {})))
}

const publicDecoderFor = (definition: PublicDurableDefinition): PublicDecoder => {
  const existing = publicDecoders.get(definition.type)

  if (existing !== undefined) return existing
  const created = compilePublicDecoder(definition)
  publicDecoders.set(definition.type, created)

  return created
}

export const toPublic = (event: ReadEvent): PublicDurableEvent | undefined => {
  if (!isCurrent(event)) return undefined
  const definition = publicDefinitions.get(event.type)

  if (definition === undefined) return undefined

  return publicDecoderFor(definition)({
    eventId: event.id,
    createdAt: event.created,
    type: definition.type,
    durable: event.durable,
    data: event.data,
  })
}

export interface StoredRow {
  readonly id: string
  readonly aggregateId: string
  readonly seq: number
  readonly created: number
  readonly type: string
  readonly data: string
}

const strict = { onExcessProperty: "error" } as const

export type EncodedData = Schema.Codec.Encoded<ReadDefinition["data"]>

type DataEncoder = ReturnType<typeof Schema.encodeUnknownEffect<ReadDefinition["data"]>>

type PublishedDecoder = ReturnType<typeof Schema.decodeUnknownEffect<AnyDurableDefinition>>

type ReadDecoder = ReturnType<typeof Schema.decodeUnknownEffect<ReadDefinition>>

type StoredDecoder = ReturnType<typeof Schema.decodeUnknownEffect<Schema.Decoder<unknown>>>

const dataEncoders = new Map<ReadDefinition, DataEncoder>()
const publishedDecoders = new Map<AnyDurableDefinition, PublishedDecoder>()
const readDecoders = new Map<ReadDefinition, ReadDecoder>()
const storedDecoders = new WeakMap<Schema.Decoder<unknown>, StoredDecoder>()

const dataEncoderFor = (definition: ReadDefinition) => {
  const existing = dataEncoders.get(definition)

  if (existing !== undefined) return existing
  const created = Schema.encodeUnknownEffect(definition.data)
  dataEncoders.set(definition, created)

  return created
}

const publishedDecoderFor = (definition: AnyDurableDefinition) => {
  const existing = publishedDecoders.get(definition)

  if (existing !== undefined) return existing
  const created = Schema.decodeUnknownEffect(definition)
  publishedDecoders.set(definition, created)

  return created
}

const readDecoderFor = (definition: ReadDefinition) => {
  const existing = readDecoders.get(definition)

  if (existing !== undefined) return existing
  const created = Schema.decodeUnknownEffect(definition)
  readDecoders.set(definition, created)

  return created
}

const storedDecoderFor = (schema: Schema.Decoder<unknown>) => {
  const existing = storedDecoders.get(schema)

  if (existing !== undefined) return existing
  const created = Schema.decodeUnknownEffect(schema)
  storedDecoders.set(schema, created)

  return created
}

export const encodeData = <T>(
  definition: AnyDurableDefinition,
  data: T,
): Effect.Effect<readonly [EncodedData, string], Schema.SchemaError> =>
  dataEncoderFor(definition)(data, strict).pipe(Effect.map((encoded) => [encoded, JSON.stringify(encoded)] as const))

export const encodeJson = <T>(definition: AnyDurableDefinition, data: T): Effect.Effect<string, Schema.SchemaError> =>
  encodeData(definition, data).pipe(Effect.map(([, json]) => json))

export const decodePublished = (
  definition: AnyDurableDefinition,
  row: Omit<StoredRow, "type" | "data"> & { readonly data: EncodedData },
): Effect.Effect<DurableEvent, InvalidDurableEvent> =>
  publishedDecoderFor(definition)(
    {
      id: row.id,
      type: definition.type,
      created: row.created,
      durable: {
        aggregateId: row.aggregateId,
        seq: row.seq,
        version: definition.durable.version,
      },
      data: row.data,
    },
    strict,
  ).pipe(
    Effect.mapError(
      (cause) =>
        new InvalidDurableEvent({
          aggregateId: row.aggregateId,
          seq: row.seq,
          type: Event.versionedType(definition.type, definition.durable.version),
          message: `event ${row.aggregateId} ${row.seq}: ${definition.type} does not decode: ${cause.message}`,
        }),
    ),
  )

export const decodeRow = (row: StoredRow): Effect.Effect<ReadEvent, InvalidDurableEvent> => {
  const where = `event ${row.aggregateId} ${row.seq}`

  const refuse = (message: string) =>
    new InvalidDurableEvent({
      aggregateId: row.aggregateId,
      seq: row.seq,
      type: row.type,
      message: `${where}: ${message}`,
    })

  const definition = DurableEvents.get(row.type)

  if (definition === undefined) return Effect.fail(refuse(`${row.type} is not in the durable event manifest`))

  const stored = definition.previous.find(
    (previous) => Event.versionedType(previous.type ?? definition.type, previous.version) === row.type,
  )?.schema

  return Effect.try({
    try: () => JSON.parse(row.data),
    catch: (cause) => refuse(`${row.type} data is not JSON: ${String(cause)}`),
  }).pipe(
    Effect.flatMap((json) =>
      stored === undefined
        ? Effect.succeed(json)
        : storedDecoderFor(stored)(json, strict).pipe(
            Effect.flatMap((decoded) => dataEncoderFor(definition)(decoded)),
            Effect.mapError((cause) => refuse(`${row.type} does not decode: ${cause.message}`)),
          ),
    ),
    Effect.flatMap((json) =>
      readDecoderFor(definition)(
        {
          id: row.id,
          type: definition.type,
          created: row.created,
          durable: {
            aggregateId: row.aggregateId,
            seq: row.seq,
            version: definition.durable.version,
          },
          data: json,
        },
        strict,
      ).pipe(Effect.mapError((cause) => refuse(`${row.type} does not decode: ${cause.message}`))),
    ),
  )
}
