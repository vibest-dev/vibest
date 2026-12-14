import { SHUTDOWN_DEADLINE, SHUTDOWN_FLUSH } from "@vibest/client/client"
import type { Releases } from "@vibest/util/layer-node"
import { Console, Deferred, Duration, Effect, Stream } from "effect"

export interface ShutdownHost {
  readonly signals: Stream.Stream<string>
  readonly exit: (code: number) => Effect.Effect<void>
}

const releasingText = (reason: string, pending: ReturnType<Releases["pending"]>) =>
  [
    `${reason}; exiting. Still releasing:`,
    ...(pending.length > 0
      ? pending.map((item) => `  ${(item.ms / 1000).toFixed(1)}s  ${item.name}`)
      : ["  nothing tracked; the stuck finalizer is outside any LayerNode layer"]),
  ].join("\n")

export const install = (host: ShutdownHost, releases: Releases, stopRequested: Deferred.Deferred<void>) =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<string>()

    yield* Deferred.await(started).pipe(
      Effect.flatMap((cause) =>
        Effect.gen(function* () {
          yield* Effect.logInfo("shutdown started", { cause })
          yield* Effect.sleep(SHUTDOWN_DEADLINE)
          const pending = releases.pending()
          yield* Effect.logError("shutdown deadline exceeded", {
            deadline: Duration.format(SHUTDOWN_DEADLINE),
            releasing: pending.map((item) => `${item.name} for ${item.ms}ms`),
          })
          yield* Effect.sleep(SHUTDOWN_FLUSH)
          yield* host.exit(1)
        }),
      ),
      Effect.forkScoped,
    )

    yield* host.signals.pipe(
      Stream.runForEach((signal) =>
        Effect.flatMap(Deferred.succeed(started, signal), (first) =>
          first
            ? Effect.void
            : Console.error(releasingText(`received ${signal} again during shutdown`, releases.pending())).pipe(
                Effect.andThen(host.exit(1)),
              ),
        ),
      ),
      Effect.forkScoped,
    )

    yield* Deferred.await(stopRequested).pipe(
      Effect.andThen(Deferred.succeed(started, "stop request")),
      Effect.forkScoped,
    )
  })
