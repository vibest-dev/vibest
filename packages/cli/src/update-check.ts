import { VibestCommand } from "@vibest/schema/layout"
import { Server } from "@vibest/schema/server"
import { Clock, Duration, Effect, Exit, Ref, Schedule } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export const UPDATE_CHECK_EVERY = Duration.hours(1)

export const checkEveryHour = <R>(lookup: Effect.Effect<string, unknown, R>) =>
  Effect.gen(function* () {
    const status = yield* Ref.make(Server.NOT_CHECKED)

    const check = Effect.gen(function* () {
      yield* Ref.update(status, (s) => ({ ...s, checking: true }))
      const found = yield* Effect.exit(lookup)
      const now = yield* Clock.currentTimeMillis
      yield* Ref.update(status, (s) =>
        Exit.isSuccess(found)
          ? { checked: now, latest: found.value, checking: false }
          : { ...s, checked: null, checking: false },
      )
    })

    yield* Effect.forkScoped(Effect.repeat(check, Schedule.spaced(UPDATE_CHECK_EVERY)))

    return Ref.get(status)
  })

const latestOf = (vibest: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    const printed = yield* spawner.string(
      ChildProcess.make(vibest, ["upgrade", "--print-latest"], { stdin: "ignore", stderr: "ignore" }),
    )

    const version = printed.trim()

    return version === "" ? yield* Effect.fail(new Error("no release lookup for this install")) : version
  }).pipe(Effect.timeout("1 minute"))

export const updater = Effect.gen(function* () {
  const self = yield* VibestCommand

  if (self.length !== 1) return Effect.succeed(Server.NOT_CHECKED)

  return yield* checkEveryHour(latestOf(self[0]!))
})
