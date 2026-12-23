import type { Session } from "@vibest/schema/session"
import type { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Queue, Schedule, Stream } from "effect"

import { Transcript } from "./transcript.ts"

export * as SessionWriting from "./writing.ts"

export interface Interface {
  readonly write: (id: Session.Id, live: T.Live) => Effect.Effect<{ readonly watched: boolean }>
  readonly watch: (id: Session.Id) => Stream.Stream<T.Live>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionWriting") {}

interface Watcher {
  readonly sessionId: Session.Id
  readonly queue: Queue.Queue<T.Live>
}

const RECORD_POLL = Schedule.spaced("100 millis")

const RECORD_WAIT = "2 seconds"

const lastText = (messages: T.Page["messages"]) =>
  messages
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .findLast((part) => part.type === "text")?.text

const make = Effect.gen(function* () {
  const transcript = yield* Transcript.Service
  const writing = new Map<string, T.Live>()
  const lastTurn = new Map<string, string>()
  const watchers = new Set<Watcher>()

  const watching = (id: Session.Id) => [...watchers].filter((watcher) => watcher.sessionId === id)

  const recorded = (id: Session.Id, text: string) =>
    Effect.suspend(() => transcript.page(id, { after: lastTurn.get(id), limit: 50 })).pipe(
      Effect.map(({ messages, cursor, replaced }) => {
        if (cursor.after !== null) lastTurn.set(id, cursor.after)

        return messages.length === 0 || replaced || lastText(messages)?.trim().startsWith(text.trim()) === true
      }),
      Effect.orElseSucceed(() => true),
      Effect.repeat({ until: (done) => done, schedule: RECORD_POLL }),
      Effect.timeoutOption(RECORD_WAIT),
    )

  return Service.of({
    write: Effect.fn("SessionWriting.write")(function* (id, live) {
      const text = writing.get(id)?.parts.findLast((part) => part.type === "text")?.text

      if (live.parts.length === 0 && text !== undefined && watching(id).length > 0) yield* recorded(id, text)

      if (live.parts.length === 0) writing.delete(id)
      else writing.set(id, live)

      const now = watching(id)

      for (const { queue } of now) Queue.offerUnsafe(queue, live)

      return { watched: now.length > 0 }
    }),
    watch: (id) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.sliding<T.Live>(1)
          const watcher = { sessionId: id, queue }
          yield* Effect.acquireRelease(
            Effect.sync(() => watchers.add(watcher)),
            () => Effect.sync(() => watchers.delete(watcher)),
          )
          const now = writing.get(id)

          if (now !== undefined) Queue.offerUnsafe(queue, now)

          return Stream.fromQueue(queue)
        }),
      ),
  })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Transcript.node] })
