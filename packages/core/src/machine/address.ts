import { AllDurableDefinitions } from "@vibest/schema/durable-event-manifest"
import { Event } from "@vibest/schema/event"
import { address, SessionEdit, SessionPrefix } from "@vibest/schema/id"
import { Effect, Predicate, Schema } from "effect"

import type { SessionStore } from "../session/store.ts"

export * as Address from "./address.ts"

type Parents = Pick<SessionStore.Interface, "sessionParents">

type EditFn = (id: string) => string

const durableByType = new Map<string, (typeof AllDurableDefinitions)[number]>(
  AllDurableDefinitions.map((definition) => [definition.type, definition]),
)

const isJsonObject = (value: Schema.Json): value is Schema.JsonObject => Predicate.isObject(value)

const withEdit = <A, E, R>(edit: EditFn, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provideService(SessionEdit, edit))

const decodeCodec = <A>(schema: Schema.Codec<A>, wire: Schema.Json) =>
  Schema.decodeUnknownEffect(Schema.toCodecJson(schema))(wire)

const mirrorAggregate = (wire: Schema.Json, value: Schema.Json): Schema.Json => {
  if (!isJsonObject(wire) || !isJsonObject(value)) return value

  const type = value.type

  if (!Predicate.isString(type)) return value

  const definition = durableByType.get(type)

  if (definition === undefined) return value

  const durable = value.durable
  const data = value.data

  if (durable === undefined || data === undefined || !isJsonObject(durable) || !isJsonObject(data)) return value

  const wireDurable = wire.durable
  const wireData = wire.data

  if (wireDurable === undefined || wireData === undefined || !isJsonObject(wireDurable) || !isJsonObject(wireData))
    return value

  const field = definition.durable.aggregate
  const previous = wireData[field]
  const next = data[field]

  if (
    previous !== wireDurable.aggregateId ||
    !Predicate.isString(next) ||
    next === wireDurable.aggregateId ||
    !Predicate.isString(wireDurable.aggregateId)
  )
    return value

  const mirrored: Schema.JsonObject = { ...value, durable: { ...durable, aggregateId: next } }

  return mirrored
}

const localizeStored = (wire: Schema.Json, edit: EditFn) =>
  Effect.gen(function* () {
    const stored = yield* decodeCodec(Event.Stored, wire)
    const definition = durableByType.get(stored.type)

    if (definition === undefined) return yield* Schema.encodeEffect(Schema.toCodecJson(Event.Stored))(stored)

    const dataJson = yield* Schema.decodeUnknownEffect(Schema.Json)(stored.data)
    const dataSchema: Schema.Codec<unknown> = definition.data
    const typed = yield* withEdit(edit, decodeCodec(dataSchema, dataJson))
    const encodedTyped = yield* Schema.encodeEffect(Schema.toCodecJson(dataSchema))(typed)
    const encodedData = yield* Schema.decodeUnknownEffect(Schema.Json)(encodedTyped)

    const data = isJsonObject(dataJson) && isJsonObject(encodedData) ? { ...dataJson, ...encodedData } : encodedData

    const encoded = yield* Schema.encodeEffect(Schema.toCodecJson(Event.Stored))({ ...stored, data })

    return mirrorAggregate(wire, encoded)
  })

const localizeCodec = <A>(schema: Schema.Codec<A>, wire: Schema.Json, edit: EditFn) =>
  withEdit(edit, decodeCodec(schema, wire)).pipe(
    Effect.flatMap((decoded) => Schema.encodeEffect(Schema.toCodecJson(schema))(decoded)),
    Effect.map((encoded) => mirrorAggregate(wire, encoded)),
  )

const restore = <A>(value: A, wire: Schema.Json, next: Schema.Json): A => {
  if (next === wire) return value

  const restored: A = JSON.parse(JSON.stringify(next))

  return restored
}

export const localizedStored = (sessionStore: Parents, machine: string, value: Event.Stored) =>
  Effect.gen(function* () {
    const wire = yield* Schema.encodeEffect(Schema.toCodecJson(Event.Stored))(value)

    const seen = new Set<string>()
    const ids: Array<string> = []

    const collect: EditFn = (id) => {
      if (SessionPrefix.test(id) && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }

      return id
    }

    yield* localizeStored(wire, collect)

    const own = ids.length === 0 ? new Set<string>() : new Set((yield* sessionStore.sessionParents(ids)).keys())
    const qualify: EditFn = (id) => (SessionPrefix.test(id) && !own.has(id) ? address(machine, id) : id)
    const next = yield* localizeStored(wire, qualify)

    return restore(value, wire, next)
  }).pipe(Effect.orDie)

export const localized = <A>(
  sessionStore: Parents,
  machine: string,
  schema: Schema.Codec<unknown>,
  value: A,
): Effect.Effect<A> => {
  const body = Effect.gen(function* () {
    const wire = yield* Schema.encodeUnknownEffect(Schema.toCodecJson(schema))(value).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Json)),
    )

    const seen = new Set<string>()
    const ids: Array<string> = []

    const collect: EditFn = (id) => {
      if (SessionPrefix.test(id) && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }

      return id
    }

    yield* localizeCodec(schema, wire, collect)

    const own = ids.length === 0 ? new Set<string>() : new Set((yield* sessionStore.sessionParents(ids)).keys())
    const qualify: EditFn = (id) => (SessionPrefix.test(id) && !own.has(id) ? address(machine, id) : id)
    const next = yield* localizeCodec(schema, wire, qualify)

    if (next === wire) return value

    if (value instanceof Error) {
      const remounted: A = Object.assign(Object.create(Object.getPrototypeOf(value)), JSON.parse(JSON.stringify(next)))

      return remounted
    }

    return restore(value, wire, next)
  })

  return body.pipe(Effect.orDie)
}
