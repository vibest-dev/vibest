import {
  Clock,
  Deferred,
  Duration,
  Effect,
  type FileSystem,
  type Layer,
  type Path,
  PubSub,
  Schedule,
  type Scope,
} from "effect"

import { inLoginShell, launchLine, typedLine } from "./launch.ts"
import { reconnectSchedule } from "./reconnect.ts"
import {
  define,
  eventsFrom,
  type Launch,
  RuntimeError,
  type RuntimeEvent,
  type TypedRuntimeDefinition,
} from "./runtime.ts"

export type Foreground = "shell" | "program" | "starting"

export interface Info {
  readonly ended?: { readonly reason: string; readonly exitCode?: number | undefined } | undefined
  readonly foreground: Foreground
  readonly typedAt?: number | undefined
}

export interface Kit<T> {
  readonly follow: (channel: string) => Effect.Effect<void>
  readonly reset: (channel: string, live?: ReadonlyArray<readonly [T, boolean]>) => Effect.Effect<void>
  readonly running: (terminal: T) => void
  readonly foreground: (terminal: T, foreground: Foreground) => Effect.Effect<void>
  readonly exited: (terminal: T) => Effect.Effect<void>
  readonly publish: (event: RuntimeEvent<T>) => Effect.Effect<void>
  readonly program: (launch: Launch) => Effect.Effect<ReadonlyArray<string> | undefined, RuntimeError>
}

export interface Driver<T> {
  readonly definition: Omit<TypedRuntimeDefinition<T>, "process" | "run" | "close" | "events" | "format"> & {
    readonly format: (terminal: T) => string
  }
  readonly channel?: (terminal: T) => string
  readonly attempts?: (channel: string) => number
  readonly busyFromProcess?: boolean
  readonly subscribe: (channel: string) => Effect.Effect<boolean>
  readonly info: (terminal: T) => Effect.Effect<Info, RuntimeError>
  readonly type: (terminal: T, line: string) => Effect.Effect<void, RuntimeError>
  readonly typed?: (terminal: T, at: number | undefined) => Effect.Effect<void, RuntimeError>
  readonly close: (terminal: T) => Effect.Effect<void, RuntimeError>
}

export const TYPED_LAUNCH_MS = 120_000

const SHELL_WAIT = Duration.seconds(30)

const FOLLOW_BACKOFF = reconnectSchedule({ first: Duration.millis(500), max: Duration.seconds(30) })

const followLoop = (subscribeOnce: Effect.Effect<boolean>, onSubscribed: Effect.Effect<void>, attempts: number) =>
  Effect.gen(function* () {
    let failures = 0
    let step = yield* Schedule.toStep(FOLLOW_BACKOFF)

    while (failures < attempts) {
      const subscribed = yield* subscribeOnce

      if (subscribed) {
        yield* onSubscribed
        step = yield* Schedule.toStep(FOLLOW_BACKOFF)
      }

      failures = subscribed ? 1 : failures + 1
      const [, delay] = yield* Effect.orDie(step(yield* Clock.currentTimeMillis, undefined))
      yield* Effect.sleep(delay)
    }
  })

export const shellRuntime = <T>(
  options: {
    readonly scope: Scope.Scope
    readonly shell: string
    readonly platform: Layer.Layer<FileSystem.FileSystem | Path.Path>
    readonly typedLaunch?: Duration.Input | undefined
  },
  build: (kit: Kit<T>) => Effect.Effect<Driver<T>>,
) =>
  Effect.gen(function* () {
    const typedLaunchMs = Duration.toMillis(options.typedLaunch ?? Duration.millis(TYPED_LAUNCH_MS))
    const events = yield* PubSub.unbounded<RuntimeEvent<T>>()
    const busy = new Map<string, string>()
    const typedAt = new Map<string, number>()
    const waiting = new Map<string, Set<Deferred.Deferred<void>>>()
    const following = new Set<string>()
    const keyOf = (terminal: T) => driver.definition.format(terminal)
    const channelOf = (terminal: T) => driver.channel?.(terminal) ?? ""
    const publish = (event: RuntimeEvent<T>) => PubSub.publish(events, event).pipe(Effect.asVoid)

    const wake = (key: string) =>
      Effect.forEach(waiting.get(key) ?? [], (waiter) => Deferred.succeed(waiter, undefined), { discard: true })

    const written = <A>(line: Effect.Effect<A, { readonly message: string }, FileSystem.FileSystem | Path.Path>) =>
      line.pipe(
        Effect.mapError((e) => new RuntimeError({ code: "failed", message: e.message })),
        Effect.provide(options.platform),
      )

    const running = (terminal: T) => {
      busy.set(keyOf(terminal), channelOf(terminal))
      typedAt.delete(keyOf(terminal))
    }

    const exited = (terminal: T) => {
      busy.delete(keyOf(terminal))
      typedAt.delete(keyOf(terminal))

      return wake(keyOf(terminal)).pipe(Effect.andThen(publish({ type: "exited", terminal })))
    }

    const kit: Kit<T> = {
      follow: (channel) =>
        Effect.suspend(() => {
          if (following.has(channel)) return Effect.void
          following.add(channel)

          return followLoop(
            driver.subscribe(channel),
            publish({ type: "reset" }),
            driver.attempts?.(channel) ?? Number.POSITIVE_INFINITY,
          ).pipe(
            Effect.ensuring(Effect.sync(() => following.delete(channel))),
            Effect.forkIn(options.scope),
            Effect.asVoid,
          )
        }),
      reset: (channel, live) =>
        Effect.gen(function* () {
          if (live !== undefined) {
            for (const [key, owner] of busy) if (owner === channel) busy.delete(key)

            for (const [terminal, program] of live) if (program) busy.set(keyOf(terminal), channel)

            for (const [terminal] of live) if (!busy.has(keyOf(terminal))) yield* wake(keyOf(terminal))
          }

          yield* publish({ type: "reset" })
        }),
      running,
      foreground: (terminal, foreground) => {
        if (foreground === "starting") return Effect.void

        if (foreground === "program") {
          running(terminal)

          return driver.typed?.(terminal, undefined).pipe(Effect.ignore) ?? Effect.void
        }

        return busy.has(keyOf(terminal)) ? exited(terminal) : wake(keyOf(terminal))
      },
      exited,
      publish,
      program: (launch) =>
        launch.argv.length === 0
          ? Effect.succeed(undefined)
          : written(launchLine(launch)).pipe(Effect.map((argv) => inLoginShell(options.shell, argv))),
    }

    const driver = yield* build(kit)
    const format = driver.definition.format

    const backToShell = (terminal: T) =>
      Deferred.make<void>().pipe(
        Effect.flatMap((back) => {
          const key = keyOf(terminal)
          const waiters = waiting.get(key) ?? new Set()
          waiting.set(key, waiters.add(back))

          return driver.info(terminal).pipe(
            Effect.flatMap((info) =>
              info.ended !== undefined
                ? Effect.fail(new RuntimeError({ code: "not_found", message: info.ended.reason }))
                : info.foreground === "shell"
                  ? Effect.void
                  : Deferred.await(back).pipe(
                      Effect.timeoutOrElse({
                        duration: SHELL_WAIT,
                        orElse: () =>
                          Effect.fail(
                            new RuntimeError({
                              code: "busy",
                              message: `terminal ${format(terminal)} did not come back to its shell within ${Duration.format(SHELL_WAIT)}`,
                            }),
                          ),
                      }),
                    ),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                waiters.delete(back)

                if (waiters.size === 0 && waiting.get(key) === waiters) waiting.delete(key)
              }),
            ),
          )
        }),
      )

    return define<T>({
      ...driver.definition,
      events: eventsFrom(events),
      close: (terminal) =>
        driver.close(terminal).pipe(
          Effect.catchIf(
            (e) => e.code === "not_found",
            () => Effect.void,
          ),
        ),
      process: (terminal) =>
        Effect.all([driver.info(terminal), Clock.currentTimeMillis]).pipe(
          Effect.map(([info, now]) => {
            if (info.ended !== undefined)
              return info.ended.exitCode === undefined
                ? { running: false }
                : { running: false, exitCode: info.ended.exitCode }

            if (info.foreground === "program" && driver.busyFromProcess === true) running(terminal)

            if (info.foreground !== "shell") return { running: true }
            const typed = info.typedAt ?? typedAt.get(keyOf(terminal))

            return { running: typed !== undefined && now - typed < typedLaunchMs }
          }),
        ),
      run: (terminal, launch) =>
        Effect.gen(function* () {
          yield* backToShell(terminal)
          const line = yield* written(typedLine(launch))
          const key = keyOf(terminal)
          const at = yield* Clock.currentTimeMillis
          typedAt.set(key, at)
          yield* driver.type(terminal, line).pipe(Effect.tapError(() => Effect.sync(() => typedAt.delete(key))))

          if (driver.typed !== undefined) yield* driver.typed(terminal, at)
        }),
    })
  })
