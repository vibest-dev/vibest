import { awaitEvent, Bus } from "@vibest/core/bus"
import { Drain } from "@vibest/core/runtime/drain"
import { ServerBusy, ServerStopping } from "@vibest/protocol/errors"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Deferred, Duration, Effect, Option } from "effect"

export * as Stop from "./stop.ts"

export const DRAIN_TIMEOUT = Duration.seconds(5)

export class Shutdown extends Context.Service<Shutdown, Deferred.Deferred<void>>()("@vibest/server/ServerShutdown") {}

export const shutdownNode = LayerNode.unbound(Shutdown)

type Blocker = { readonly id: string; readonly reason: string }

export const stopOnce = Effect.gen(function* () {
  const drain = yield* Drain.Service
  const bus = yield* Bus.Service
  const shutdown = yield* Shutdown

  return (instance: string, method: string) =>
    Effect.gen(function* () {
      if (!(yield* drain.begin)) return yield* new ServerStopping({ method })
      let last: Array<Blocker> = []
      const busy = (id: string) => ({ id, reason: "server operation still running" })

      const blockers = Effect.map(drain.pending, (pending) => {
        last = pending.map(busy)

        return last
      })

      const acceptedOnceIdle = Effect.gen(function* () {
        if ((yield* blockers).length > 0) return Option.none<true>()

        if (yield* drain.accept) return Option.some(true as const)
        last = (yield* drain.pending).map(busy)

        return Option.none<true>()
      })

      const reopenUnlessShuttingDown = Effect.flatMap(Deferred.isDone(shutdown), (done) =>
        done ? Effect.void : drain.reopen,
      )

      return yield* Effect.gen(function* () {
        const accepted = yield* awaitEvent(
          acceptedOnceIdle,
          (event) => (event.type === "drain.released" ? acceptedOnceIdle : Effect.succeed(Option.none())),
          DRAIN_TIMEOUT,
          Effect.map(acceptedOnceIdle, Option.isSome),
        ).pipe(Effect.provideService(Bus.Service, bus))

        if (!accepted) return yield* new ServerBusy({ blockers: last })
        yield* Deferred.succeed(shutdown, undefined)

        return { instance }
      }).pipe(Effect.onError(() => reopenUnlessShuttingDown))
    })
})
