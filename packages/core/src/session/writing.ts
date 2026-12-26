import type { EventStream } from "@vibest/schema/event-stream"
import type { Hook } from "@vibest/schema/hook"
import { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import type { Transcript as T } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Queue, Schedule, Stream, SubscriptionRef } from "effect"

import { Bus } from "../bus.ts"
import * as Reactor from "../reactor.ts"
import { Transcript } from "./transcript.ts"

export * as SessionWriting from "./writing.ts"

export type Change = Extract<
  EventStream.Change,
  { readonly type: `session.text.${string}` | `session.reasoning.${string}` }
>

export interface Interface {
  readonly write: (id: Session.Id, live: Hook.LiveInput) => Effect.Effect<{ readonly watched: boolean }>
  readonly watch: (id: Session.Id) => Stream.Stream<Change>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionWriting") {}

interface Writing extends Hook.LiveInput {
  readonly before: number
  cursor?: string
}

interface Watcher {
  readonly sessionId: Session.Id
  readonly queue: Queue.Queue<Writing>
}

interface Block {
  readonly type: Hook.LiveInput["parts"][number]["type"]
  readonly text: string
  readonly ordinal: number
}

const RECORD_POLL = Schedule.spaced("100 millis")

const RECORD_WAIT = "2 seconds"

const lastText = (newestFirst: ReadonlyArray<T.Message>) =>
  newestFirst
    .toReversed()
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .findLast((part) => part.type === "text")?.text

const blocksOf = ({ before, parts }: Writing): ReadonlyArray<Block> =>
  parts.flatMap((part, i) =>
    part.type === "reasoning" && i < parts.length - 1 ? [] : [{ ...part, ordinal: before + i }],
  )

const goesOn = (block: Block, now: Block) =>
  block.ordinal === now.ordinal && block.type === now.type && now.text.startsWith(block.text)

const changesOf = (
  sessionId: Session.Id,
  shown: ReadonlyArray<Block>,
  now: ReadonlyArray<Block>,
): ReadonlyArray<Change> => [
  ...shown.flatMap((block): ReadonlyArray<Change> =>
    now.some((next) => goesOn(block, next))
      ? []
      : [{ type: `session.${block.type}.ended`, data: { sessionId, ordinal: block.ordinal } }],
  ),
  ...now.flatMap((block): ReadonlyArray<Change> => {
    const { type, ordinal, text } = block
    const seen = shown.find((before) => goesOn(before, block))
    const delta = text.slice(seen?.text.length ?? 0)

    return [
      ...(seen === undefined ? [{ type: `session.${type}.started`, data: { sessionId, ordinal } } as const] : []),
      ...(type === "text" && delta !== ""
        ? [{ type: "session.text.delta", data: { sessionId, ordinal, delta } } as const]
        : []),
    ]
  }),
]

const make = Effect.gen(function* () {
  const transcript = yield* Transcript.Service
  const reactor = yield* Reactor.make
  const writing = new Map<string, Writing>()
  const watchers = yield* SubscriptionRef.make<ReadonlyArray<Watcher>>([])

  const watching = (id: Session.Id) => SubscriptionRef.getUnsafe(watchers).filter((watcher) => watcher.sessionId === id)

  const watched = (id: Session.Id) =>
    SubscriptionRef.changes(watchers).pipe(
      Stream.filter(() => watching(id).length > 0),
      Stream.runHead,
    )

  const show = (id: Session.Id, now: Writing) => {
    writing.set(id, now)

    for (const { queue } of watching(id)) Queue.offerUnsafe(queue, now)
  }

  const recorded = (id: Session.Id, last: Writing, text: string) => {
    let { cursor } = last

    return Effect.suspend(() => transcript.list(id, { limit: 50, cursor })).pipe(
      Effect.catchTag("InvalidCursor", () => transcript.list(id, { limit: 50 })),
      Effect.map(({ data, cursor: { previous } }) => {
        if (previous === undefined) return true
        cursor = previous
        const isRecorded = lastText(data)?.trim().startsWith(text.trim()) === true

        if (isRecorded) last.cursor = cursor

        return isRecorded
      }),
      Effect.orElseSucceed(() => true),
      Effect.repeat({ until: (done) => done, schedule: RECORD_POLL }),
      Effect.timeoutOption(RECORD_WAIT),
    )
  }

  const done = Effect.fnUntraced(function* (id: Session.Id) {
    const last = writing.get(id)

    if (last === undefined) return
    const text = last.parts.findLast((part) => part.type === "text")?.text

    if (text !== undefined && watching(id).length > 0) yield* recorded(id, last, text)

    if (writing.get(id) === last) show(id, { ...last, before: last.before + last.parts.length, parts: [] })
  })

  yield* reactor.on(
    [
      SessionEvent.ExecutionCompleted,
      SessionEvent.ExecutionFailed,
      SessionEvent.ExecutionInterrupted,
      SessionEvent.ExecutionUnresolved,
    ],
    (event) => {
      const id = Session.Id.make(event.data.sessionId)

      return Effect.andThen(
        done(id),
        Effect.sync(() => {
          if (writing.get(id)?.parts.length === 0) writing.delete(id)
        }),
      )
    },
  )

  return Service.of({
    write: Effect.fn("SessionWriting.write")(function* (id, { parts }) {
      if (parts.length > 0 && watching(id).length > 0) show(id, { before: 0, ...writing.get(id), parts })
      else yield* done(id)

      if (parts.length === 0) yield* watched(id)

      return { watched: watching(id).length > 0 }
    }),
    watch: (sessionId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.sliding<Writing>(1)
          const watcher: Watcher = { sessionId, queue }
          yield* Effect.acquireRelease(
            SubscriptionRef.update(watchers, (all) => [...all, watcher]),
            () => SubscriptionRef.update(watchers, (all) => all.filter((each) => each !== watcher)),
          )
          const now = writing.get(sessionId)

          if (now !== undefined) Queue.offerUnsafe(queue, now)

          return Stream.fromQueue(queue)
        }),
      ).pipe(
        Stream.mapAccum(
          (): ReadonlyArray<Block> => [],
          (shown, state) => {
            const blocks = blocksOf(state)

            return [blocks, changesOf(sessionId, shown, blocks)]
          },
        ),
      ),
  })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Bus.node, Transcript.node] })
