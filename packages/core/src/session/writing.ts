import { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import type { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Queue, Schedule, Stream } from "effect"

import { Bus } from "../bus.ts"
import * as Reactor from "../reactor.ts"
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
  after: string | undefined
}

const NOTHING: T.Live = { parts: [] }

const RECORD_POLL = Schedule.spaced("100 millis")

const RECORD_WAIT = "2 seconds"

const lastText = (messages: ReadonlyArray<T.Message>) =>
  messages
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .findLast((part) => part.type === "text")?.text

const make = Effect.gen(function* () {
  const transcript = yield* Transcript.Service
  const reactor = yield* Reactor.make
  const writing = new Map<string, T.Live>()
  const watchers = new Set<Watcher>()

  const watching = (id: Session.Id) => [...watchers].filter((watcher) => watcher.sessionId === id)

  const show = (id: Session.Id, live: T.Live) => {
    for (const { queue } of watching(id)) Queue.offerUnsafe(queue, live)
  }

  const recorded = (watcher: Watcher, text: string) => {
    let { after } = watcher

    return Effect.suspend(() => transcript.page(watcher.sessionId, { after, limit: 50 })).pipe(
      Effect.map(({ messages, cursor }) => {
        if (cursor.after === null) return true
        after = cursor.after
        const isRecorded = lastText(messages)?.trim().startsWith(text.trim()) === true

        if (isRecorded) watcher.after = after

        return isRecorded
      }),
      Effect.orElseSucceed(() => true),
      Effect.repeat({ until: (done) => done, schedule: RECORD_POLL }),
      Effect.timeoutOption(RECORD_WAIT),
    )
  }

  const done = Effect.fnUntraced(function* (id: Session.Id) {
    const last = writing.get(id)
    const text = last?.parts.findLast((part) => part.type === "text")?.text

    const [watcher] = watching(id)

    if (text !== undefined && watcher !== undefined) yield* recorded(watcher, text)

    if (last === undefined || writing.get(id) !== last) return
    writing.delete(id)
    show(id, NOTHING)
  })

  yield* reactor.on(
    [
      SessionEvent.ExecutionCompleted,
      SessionEvent.ExecutionFailed,
      SessionEvent.ExecutionInterrupted,
      SessionEvent.ExecutionUnresolved,
    ],
    (event) => done(Session.Id.make(event.data.sessionId)),
  )

  return Service.of({
    write: Effect.fn("SessionWriting.write")(function* (id, live) {
      if (live.parts.length === 0) yield* done(id)
      else {
        writing.set(id, live)
        show(id, live)
      }

      return { watched: watching(id).length > 0 }
    }),
    watch: (id) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.sliding<T.Live>(1)
          const watcher: Watcher = { sessionId: id, queue, after: undefined }
          yield* Effect.acquireRelease(
            Effect.sync(() => watchers.add(watcher)),
            () => Effect.sync(() => watchers.delete(watcher)),
          )
          Queue.offerUnsafe(queue, writing.get(id) ?? NOTHING)

          return Stream.fromQueue(queue)
        }),
      ),
  })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Bus.node, Transcript.node] })
