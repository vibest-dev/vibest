import { Schema } from "effect"

import { Event, PositiveInt, ProcessEndReason, Actor, HistoricalActor, StoredActor } from "./event.ts"
import { Routing, StoredRouting } from "./plugin.ts"
import { TerminalTarget } from "./terminal.ts"

export * as ProcessEvent from "./process-event.ts"

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const Base = { sessionId: Text, processId: PositiveInt }
const Integration = Schema.Struct({ version: Text, protocol: Schema.Int })
const options = { durable: { aggregate: "sessionId", version: 1 } } as const

const next = { durable: { aggregate: "sessionId", version: 2 } } as const

const started = {
  ...Base,
  harness: Text,
  provider: optional(Text),
  model: optional(Text),
  routing: optional(Routing),
  harnessSessionId: optional(Text),
  runtime: Text,
  terminal: optional(TerminalTarget),
  pid: optional(PositiveInt),
  candidate: optional(Schema.Literal(true)),
}

export const Started = Event.durable({
  type: "process.started",
  ...next,
  schema: started,
  previous: [
    {
      version: 1,
      schema: Schema.Struct({ ...started, routing: optional(StoredRouting) }).pipe(
        Schema.encodeKeys({ harnessSessionId: "resume" }),
      ),
    },
  ],
})

export type Started = Event.Payload<typeof Started>

const updated = {
  ...Base,
  terminal: optional(TerminalTarget),
  pid: optional(PositiveInt),
  harnessSessionId: optional(Text),
  integration: optional(Integration),
}

export const Updated = Event.durable({
  type: "process.updated",
  ...next,
  schema: updated,
  previous: [
    { version: 1, schema: Schema.Struct(updated).pipe(Schema.encodeKeys({ harnessSessionId: "conversation" })) },
  ],
})

export type Updated = Event.Payload<typeof Updated>

export const Ready = Event.durable({
  type: "process.ready",
  ...options,
  schema: {
    ...Base,
    pid: optional(PositiveInt),
    integration: optional(Integration),
  },
})

export type Ready = Event.Payload<typeof Ready>

const ended = {
  ...Base,
  reason: ProcessEndReason,
  actor: optional(HistoricalActor),
  failure: optional(Text),
}

export const HistoricalEnded = Event.durable({
  type: "process.ended",
  ...next,
  schema: ended,
  previous: [{ version: 1, schema: Schema.Struct({ ...ended, actor: optional(StoredActor) }) }],
})

export const Ended = Event.durable({
  type: "process.ended",
  durable: { aggregate: "sessionId", version: 3 },
  schema: { ...ended, actor: optional(Actor) },
})

export type Ended = Event.Payload<typeof Ended>

export const Internal = Event.inventory(Started, Updated, Ready, Ended)
