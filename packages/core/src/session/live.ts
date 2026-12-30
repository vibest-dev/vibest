import type { Actor } from "@vibest/schema/event"
import type { AgentStatus, Git } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Equal, HashMap, Layer, Option, Ref, SynchronizedRef } from "effect"

import { executionStateOf, type SessionRow } from "../database/rows.ts"
import type { HarnessDefinition } from "../plugin/domains.ts"
import type { AgentSeen } from "../runtime/registry.ts"

export * as SessionLive from "./live.ts"

const TURN_ENDS: ReadonlySet<string> = new Set(["completed", "interrupted", "failed"])

export const blockedByFailure = (definition: HarnessDefinition | undefined, session: SessionRow) =>
  executionStateOf(session) === "failed" ? definition?.blockedByFailure : undefined

export const afterTurn = <Seen extends AgentSeen>(
  definition: HarnessDefinition | undefined,
  session: SessionRow,
  seen: Seen,
) =>
  seen === "working" && definition?.promptStartsTurn === true && TURN_ENDS.has(executionStateOf(session))
    ? ("idle" as const)
    : seen

export const statusNow = (definition: HarnessDefinition | undefined, row: SessionRow): AgentStatus => {
  const seen = afterTurn(definition, row, row.status)

  return seen === definition?.failureStatus && executionStateOf(row) === "failed" && !row.asks ? "error" : seen
}

export interface Tracked {
  readonly blockedNotified: Ref.Ref<number | undefined>
  readonly blockedAt: Ref.Ref<number>
  readonly typing: Ref.Ref<string | undefined>
  readonly stopping: Ref.Ref<boolean>
  readonly archiver: Ref.Ref<Actor | undefined>
  readonly launchRechecked: Ref.Ref<boolean>
  readonly forgetOnRelease: Ref.Ref<boolean>
  readonly interruptedBy: Ref.Ref<{ readonly execution: number; readonly actor: Actor } | undefined>
}

const newTracked: Effect.Effect<Tracked> = Effect.all({
  blockedNotified: Ref.make<number | undefined>(undefined),
  blockedAt: Ref.make(0),
  typing: Ref.make<string | undefined>(undefined),
  stopping: Ref.make(false),
  archiver: Ref.make<Actor | undefined>(undefined),
  launchRechecked: Ref.make(false),
  forgetOnRelease: Ref.make(false),
  interruptedBy: Ref.make<{ readonly execution: number; readonly actor: Actor } | undefined>(undefined),
})

export const make = Effect.gen(function* () {
  const tracked = yield* SynchronizedRef.make(HashMap.empty<string, Tracked>())
  const statuses = new Map<string, AgentStatus>()
  const gits = new Map<string, { readonly state: Git | null; readonly epoch: number | undefined }>()
  const asking = new Set<string>()
  const handing = new Set<string>()
  const compacting = new Set<string>()

  const track = Effect.fn("SessionLive.track")((id: string) =>
    SynchronizedRef.modifyEffect(tracked, (map) =>
      Option.match(HashMap.get(map, id), {
        onSome: (r) => Effect.succeed([r, map] as const),
        onNone: () => newTracked.pipe(Effect.map((r) => [r, HashMap.set(map, id, r)] as const)),
      }),
    ),
  )

  const stop = Effect.fn("SessionLive.stop")((id: string, actor?: Actor) =>
    SynchronizedRef.modifyEffect(tracked, (map) =>
      Effect.gen(function* () {
        const r = Option.getOrUndefined(HashMap.get(map, id)) ?? (yield* newTracked)
        const already = yield* Ref.getAndSet(r.stopping, true)

        if (!already) yield* Ref.set(r.archiver, actor)

        return [{ r, already }, HashMap.set(map, id, r)] as const
      }),
    ),
  )

  const forget = Effect.fn("SessionLive.forget")((id: string) =>
    SynchronizedRef.updateEffect(tracked, (map) =>
      Effect.gen(function* () {
        const r = Option.getOrUndefined(HashMap.get(map, id))

        if (r === undefined) return map

        if ((yield* Ref.get(r.stopping)) || (yield* Ref.get(r.typing)) !== undefined) {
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
        yield* Ref.set(r.archiver, undefined)
        const done = ended || (yield* Ref.get(r.forgetOnRelease))

        return done && (yield* Ref.get(r.typing)) === undefined ? HashMap.remove(map, id) : map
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
      compacting.delete(id)
    }),
  )

  const ended = Effect.fn("SessionLive.ended")((id: string) =>
    Effect.sync(() => {
      statuses.delete(id)
      gits.delete(id)
      compacting.delete(id)
    }),
  )

  const isCompacting = Effect.fn("SessionLive.isCompacting")((id: string) => Effect.sync(() => compacting.has(id)))

  const setCompacting = Effect.fn("SessionLive.setCompacting")((id: string, running: boolean) =>
    Effect.sync(() => {
      if (running) compacting.add(id)
      else compacting.delete(id)
    }),
  )

  const status = Effect.fn("SessionLive.status")((id: string): Effect.Effect<AgentStatus> =>
    Effect.sync(() => statuses.get(id) ?? "unknown"),
  )

  const git = Effect.fn("SessionLive.git")((id: string): Effect.Effect<Git | null | undefined> =>
    Effect.sync(() => gits.get(id)?.state),
  )

  const setGit = Effect.fn("SessionLive.setGit")(
    (id: string, state: Git | null, epoch?: number): Effect.Effect<boolean> =>
      Effect.sync(() => {
        const current = gits.get(id)

        if (epoch !== undefined && current?.epoch !== undefined && epoch < current.epoch) return false
        const nextEpoch = epoch ?? current?.epoch
        const changed = current === undefined || !Equal.equals(current.state, state)

        if (changed || nextEpoch !== current.epoch) gits.set(id, { state, epoch: nextEpoch })

        return changed
      }),
  )

  const isAsking = Effect.fn("SessionLive.isAsking")((id: string) => Effect.sync(() => asking.has(id)))

  const setAsking = Effect.fn("SessionLive.setAsking")((id: string, asks: boolean) =>
    Effect.sync(() => {
      if (asks) asking.add(id)
      else asking.delete(id)
    }),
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

  const archiver = (id: string) =>
    SynchronizedRef.get(tracked).pipe(
      Effect.flatMap((map) =>
        Option.match(HashMap.get(map, id), {
          onNone: () => Effect.succeed(undefined),
          onSome: (r) => Ref.get(r.archiver),
        }),
      ),
    )

  const isTyping = (id: string) =>
    SynchronizedRef.get(tracked).pipe(
      Effect.flatMap((map) =>
        Option.match(HashMap.get(map, id), {
          onNone: () => Effect.succeed(false),
          onSome: (r) => Effect.map(Ref.get(r.typing), (text) => text !== undefined),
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
      gits: gits.size,
      handing: handing.size,
    }
  })

  return {
    track,
    interruption,
    archiver,
    isTyping,
    stop,
    forget,
    release,
    status,
    setStatus,
    git,
    setGit,
    isAsking,
    setAsking,
    isCompacting,
    setCompacting,
    forgetProcess,
    ended,
    beginHandoff,
    endHandoff,
    size,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionLive") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
