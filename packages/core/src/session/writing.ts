import type { Session } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Queue, Stream } from "effect"

export * as SessionWriting from "./writing.ts"

export interface Interface {
  readonly write: (id: Session.Id, live: Transcript.Live) => Effect.Effect<{ readonly watched: boolean }>
  readonly watch: (id: Session.Id) => Stream.Stream<Transcript.Live>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionWriting") {}

interface Watcher {
  readonly sessionId: Session.Id
  readonly queue: Queue.Queue<Transcript.Live>
}

export const layer = Layer.sync(Service, () => {
  const writing = new Map<string, Transcript.Live>()
  const watchers = new Set<Watcher>()

  return Service.of({
    write: (id, live) =>
      Effect.sync(() => {
        if (live.parts.length === 0) writing.delete(id)
        else writing.set(id, live)

        const watching = [...watchers].filter((watcher) => watcher.sessionId === id)

        for (const { queue } of watching) Queue.offerUnsafe(queue, live)

        return { watched: watching.length > 0 }
      }),
    watch: (id) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.sliding<Transcript.Live>(1)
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

export const node = LayerNode.make({ service: Service, layer, deps: [] })
