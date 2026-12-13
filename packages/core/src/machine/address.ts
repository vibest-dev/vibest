import { DurableEvents } from "@vibest/schema/durable-event-manifest"
import { Event } from "@vibest/schema/event"
import { EventStream } from "@vibest/schema/event-stream"
import { address, SessionEdit, SessionPrefix } from "@vibest/schema/id"
import { Effect, Predicate, Schema } from "effect"

import type { SessionStore } from "../session/store.ts"

export * as Address from "./address.ts"

type Parents = Pick<SessionStore.Interface, "sessionParents">

export const project = Effect.fn("Address.project")(function* <A, E>(
  sessionStore: Parents,
  machine: string,
  decode: Effect.Effect<A, E>,
) {
  const ids = new Set<string>()

  const value = yield* Effect.provideService(decode, SessionEdit, (id) => {
    if (SessionPrefix.test(id)) ids.add(id)

    return id
  })

  if (ids.size === 0) return value
  const local = yield* sessionStore.sessionParents([...ids])

  return yield* Effect.provideService(decode, SessionEdit, (id) =>
    ids.has(id) && !local.has(id) ? address(machine, id) : id,
  )
})

export const localized = Effect.fn("Address.localized")(function* <A>(
  sessionStore: Parents,
  machine: string,
  schema: Schema.Codec<A, unknown>,
  value: NoInfer<A>,
) {
  const codec = Schema.toCodecJson(schema)
  const wire = yield* Schema.encodeEffect(codec)(value)

  return yield* project(sessionStore, machine, Schema.decodeEffect(codec)(wire))
}, Effect.orDie)

const definitionOf = (row: Event.Stored) => {
  const definition = DurableEvents.get(Event.versionedType(row.type, row.durable.version))

  return definition?.type === row.type && definition.durable.version === row.durable.version ? definition : undefined
}

const aggregate = (row: Event.Stored, definition = definitionOf(row)) =>
  definition?.durable.aggregate === "sessionId"
    ? Effect.map(SessionEdit, (edit) => ({ ...row.durable, aggregateId: edit(row.durable.aggregateId) }))
    : Effect.succeed(row.durable)

const eventCodec = Schema.toCodecJson(EventStream.Item)

const event = (wire: typeof eventCodec.Encoded) =>
  Effect.gen(function* () {
    const item = yield* Schema.decodeEffect(eventCodec)(wire)

    return "durable" in item ? { ...item, durable: yield* aggregate(item) } : item
  })

export const localizedEvent = Effect.fn("Address.localizedEvent")(function* (
  sessionStore: Parents,
  machine: string,
  item: EventStream.Item,
) {
  const wire = yield* Schema.encodeEffect(eventCodec)(item)

  return yield* project(sessionStore, machine, event(wire))
}, Effect.orDie)

const stored = (row: Event.Stored) =>
  Effect.gen(function* () {
    const definition = definitionOf(row)

    if (definition === undefined) return row
    const payload = yield* Schema.decodeUnknownEffect(definition.data)(row.data)
    const data = Predicate.isObject(row.data) ? { ...row.data, ...payload } : payload

    return { ...row, data, durable: yield* aggregate(row, definition) }
  })

export const localizedStored = Effect.fn("Address.localizedStored")(
  (sessionStore: Parents, machine: string, rows: ReadonlyArray<Event.Stored>) =>
    project(sessionStore, machine, Effect.forEach(rows, stored)),
)
