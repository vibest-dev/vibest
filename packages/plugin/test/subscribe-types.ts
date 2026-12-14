import type { Session } from "@vibest/schema"
import type { Stream } from "effect"

import type { Context, EventOf, EventType, PromiseContext } from "../src/public/plugin.ts"

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? (<T>() => T extends B ? 1 : 2) extends <T>() => T extends A ? 1 : 2
      ? true
      : false
    : false

type Must<T extends true> = T

type Yield<S> = S extends Stream.Stream<infer A, infer _E, infer _R> ? A : S extends AsyncIterable<infer A> ? A : never

declare const effect: Context
declare const promise: PromiseContext

const specific: ReadonlyArray<"session.created"> = ["session.created"]
const specificFailure: ReadonlyArray<"session.execution.failed"> = ["session.execution.failed"]
const created = effect.event.subscribe({ types: ["session.created"] })
const both = effect.event.subscribe({ types: ["session.created", "session.renamed"] })
const all = effect.event.subscribe()
const empty = effect.event.subscribe({ types: [] })
const dynamic = effect.event.subscribe({ types: specific })
const listed = promise.event.subscribe({ types: ["session.execution.failed"] })
const listedDynamic = promise.event.subscribe({ types: specificFailure })

type CreatedFact = EventOf<"session.created">

type PromiseFact = Yield<typeof listed>

type PublicEnvelope = [CreatedFact] extends [never]
  ? false
  : CreatedFact extends { readonly id: unknown }
    ? false
    : CreatedFact extends { readonly created: unknown }
      ? false
      : CreatedFact extends { readonly eventId: string; readonly createdAt: number }
        ? PromiseFact extends { readonly eventId: string; readonly createdAt: number }
          ? PromiseFact extends { readonly id: unknown }
            ? false
            : true
          : false
        : false

type Listed = ReturnType<Context["session"]["list"]> extends import("effect").Effect.Effect<infer A> ? A : never

type Sent = Parameters<Context["session"]["send"]>[1]

export type SubscribeChecks = [
  Must<PublicEnvelope>,
  Must<Equal<Yield<typeof created>, EventOf<"session.created">>>,
  Must<Equal<Yield<typeof both>, EventOf<"session.created"> | EventOf<"session.renamed">>>,
  Must<Equal<Yield<typeof all>, EventOf<EventType>>>,
  Must<Equal<Yield<typeof empty>, EventOf<EventType>>>,
  Must<Equal<Yield<typeof dynamic>, EventOf<EventType>>>,
  Must<Equal<Yield<typeof listed>, EventOf<"session.execution.failed">>>,
  Must<Equal<Yield<typeof listedDynamic>, EventOf<EventType>>>,
  Must<Equal<Listed, ReadonlyArray<Session.Info>>>,
  Must<Equal<Sent, Session.SendInput>>,
]
