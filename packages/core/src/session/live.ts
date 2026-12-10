import type { Actor } from "@vibest/schema/event"
import type { AgentStatus } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, HashMap, Layer, Option, Ref, SynchronizedRef } from "effect"

export * as SessionLive from "./live.ts"

export interface Tracked {
  readonly idleSeen: Ref.Ref<{ readonly execution: number; readonly at: number } | undefined>
  readonly blockedNotified: Ref.Ref<number | undefined>
  readonly prompting: Ref.Ref<boolean>
  readonly typedByVibest: Ref.Ref<number | undefined>
  readonly stopping: Ref.Ref<boolean>
  readonly launchRechecked: Ref.Ref<boolean>
  readonly forgetOnRelease: Ref.Ref<boolean>
  readonly interruptedBy: Ref.Ref<{ readonly execution: number; readonly actor: Actor } | undefined>
}

const newTracked: Effect.Effect<Tracked> = Effect.all({
  idleSeen: Ref.make<{ readonly execution: number; readonly at: number } | undefined>(undefined),
  blockedNotified: Ref.make<number | undefined>(undefined),
  prompting: Ref.make(false),
  typedByVibest: Ref.make<number | undefined>(undefined),
  stopping: Ref.make(false),
  launchRechecked: Ref.make(false),
  forgetOnRelease: Ref.make(false),
  interruptedBy: Ref.make<{ readonly execution: number; readonly actor: Actor } | undefined>(undefined),
})

export const make = Effect.gen(function* () {
  const tracked = yield* SynchronizedRef.make(HashMap.empty<string, Tracked>())
  const statuses = new Map<string, AgentStatus>()
  const handing = new Set<string>()

  const track = Effect.fn("SessionLive.track")((id: string) =>
    SynchronizedRef.modifyEffect(tracked, (map) =>
      Option.match(HashMap.get(map, id), {
        onSome: (r) => Effect.succeed([r, map] as const),
        onNone: () => newTracked.pipe(Effect.map((r) => [r, HashMap.set(map, id, r)] as const)),
      }),
    ),
  )

  const stop = Effect.fn("SessionLive.stop")((id: string) =>
    SynchronizedRef.modifyEffect(tracked, (map) =>
      Effect.gen(function* () {
        const r = Option.getOrUndefined(HashMap.get(map, id)) ?? (yield* newTracked)
        const already = yield* Ref.getAndSet(r.stopping, true)

        return [{ r, already }, HashMap.set(map, id, r)] as const
      }),
    ),
  )

  const forget = Effect.fn("SessionLive.forget")((id: string) =>
    SynchronizedRef.updateEffect(tracked, (map) =>
      Effect.gen(function* () {
        const r = Option.getOrUndefined(HashMap.get(map, id))

        if (r === undefined) return map

        if ((yield* Ref.get(r.stopping)) || (yield* Ref.get(r.prompting))) {
          yield* Ref.set(r.forgetOnRelease, true)

          return map
        }

        return HashMap.remove(map, id)
      }),
    ),
  )

  const release = Effect.fn("SessionLive.release")((id: string, ended: boolean) =>
    SynchronizedRef.updateEffect(tracked, (map) =>
      Effect.gen(function* () {
        const r = Option.getOrUndefined(HashMap.get(map, id))

        if (r === undefined) return map
        yield* Ref.set(r.stopping, false)
        const done = ended || (yield* Ref.get(r.forgetOnRelease))

        return done && !(yield* Ref.get(r.prompting)) ? HashMap.remove(map, id) : map
      }),
    ),
  )

  const setStatus = Effect.fn("SessionLive.setStatus")((id: string, status: AgentStatus) =>
    Effect.sync(() => {
      if (status === "unknown") statuses.delete(id)
      else statuses.set(id, status)
    }),
  )

  const forgetProcess = Effect.fn("SessionLive.forgetProcess")((id: string) =>
    Effect.sync(() => {
      statuses.delete(id)
    }),
  )

  const ended = Effect.fn("SessionLive.ended")((id: string) =>
    Effect.sync(() => {
      statuses.delete(id)
    }),
  )

  const status = Effect.fn("SessionLive.status")((id: string): Effect.Effect<AgentStatus> =>
    Effect.sync(() => statuses.get(id) ?? "unknown"),
  )

  const interrupter = (id: string, execution: number) =>
    SynchronizedRef.get(tracked).pipe(
      Effect.flatMap((map) =>
        Option.match(HashMap.get(map, id), {
          onNone: () => Effect.succeed(undefined),
          onSome: (r) =>
            Effect.map(Ref.get(r.interruptedBy), (found) => (found?.execution === execution ? found.actor : undefined)),
        }),
      ),
    )

  const interruption = (id: string) =>
    SynchronizedRef.get(tracked).pipe(
      Effect.flatMap((map) =>
        Option.match(HashMap.get(map, id), {
          onNone: () => Effect.succeed(undefined),
          onSome: (r) => Ref.get(r.interruptedBy),
        }),
      ),
    )

  const isPrompting = (id: string) =>
    SynchronizedRef.get(tracked).pipe(
      Effect.flatMap((map) =>
        Option.match(HashMap.get(map, id), {
          onNone: () => Effect.succeed(false),
          onSome: (r) => Ref.get(r.prompting),
        }),
      ),
    )

  const beginHandoff = Effect.fn("SessionLive.beginHandoff")((id: string) =>
    Effect.sync(() => {
      if (handing.has(id)) return false
      handing.add(id)

      return true
    }),
  )

  const endHandoff = Effect.fn("SessionLive.endHandoff")((id: string) =>
    Effect.sync(() => {
      handing.delete(id)
    }),
  )

  const size = Effect.gen(function* () {
    return {
      tracked: HashMap.size(yield* SynchronizedRef.get(tracked)),
      statuses: statuses.size,
      handing: handing.size,
    }
  })

  return {
    track,
    interrupter,
    interruption,
    isPrompting,
    stop,
    forget,
    release,
    status,
    setStatus,
    forgetProcess,
    ended,
    beginHandoff,
    endHandoff,
    size,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/SessionLive") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
