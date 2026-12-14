import { assert, it } from "@effect/vitest"
import { DefectMiddleware } from "@vibest/protocol/middleware"
import { ExecutionAllocationFailed, NoRuntime, SessionBusy } from "@vibest/schema/session"
import { DefectLive } from "@vibest/server/gates"
import { Effect, Logger } from "effect"

const logged = (error: ExecutionAllocationFailed | SessionBusy | NoRuntime) =>
  Effect.gen(function* () {
    const lines: Array<{ readonly message: unknown; readonly level: string }> = []
    const middleware = yield* DefectMiddleware

    const answered = middleware(
      Effect.fail(error) as never,
      {
        endpoint: { identifier: "session.run" },
      } as never,
    ) as Effect.Effect<unknown, unknown>

    yield* answered.pipe(
      Effect.ignore,
      Effect.provide(
        Logger.layer([Logger.make((entry) => void lines.push({ message: entry.message, level: entry.logLevel }))]),
      ),
    )

    return lines
  }).pipe(Effect.provide(DefectLive))

it.effect("a declared error answered with a 5xx status is logged with its cause; a 4xx is not", () =>
  Effect.gen(function* () {
    const failed = new ExecutionAllocationFailed({ message: "fatal: failed to read .git/worktrees/7c3f/commondir" })
    const lines = yield* logged(failed)
    assert.strictEqual(lines.length, 1)
    assert.strictEqual(lines[0]!.level, "Error")
    assert.include(JSON.stringify(lines[0]!.message), "commondir")
    assert.include(JSON.stringify(lines[0]!.message), "session.run")
    assert.deepStrictEqual(yield* logged(new SessionBusy({ sessionId: "ses_x", message: "busy" })), [])
  }),
)

it.effect("a declared 503 answer is logged as a warning, not an error", () =>
  Effect.gen(function* () {
    const lines = yield* logged(new NoRuntime({ message: "no runtime is online" }))
    assert.deepStrictEqual(
      lines.map((line) => line.level),
      ["Warn"],
    )
  }),
)
