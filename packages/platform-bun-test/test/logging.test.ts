import { assert, describe, it } from "@effect/vitest"
import { Logging } from "@vibest/client/logging"
import * as Platform from "@vibest/platform-bun/bun"
import { tempDirectory } from "@vibest/testkit/fakes"
import { Cause, ConfigProvider, Deferred, Effect, FileSystem, Layer, Schedule } from "effect"
import { TestConsole } from "effect/testing"

interface Cyclic {
  readonly name: string
  self?: Cyclic
}

const logged = (env: Record<string, string>, program: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const file = `${yield* tempDirectory("vibest-log-")}/logs/vibestd.log`
    yield* program.pipe(Effect.provide(Logging.layer(file)), Effect.scoped)
    const text = yield* fs.readFileString(file)

    return {
      lines: text.split("\n").filter((line) => line !== ""),
      stderr: (yield* TestConsole.errorLines).map(String),
    }
  }).pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    Effect.provide(Layer.fresh(TestConsole.layer)),
  )

const all = Effect.gen(function* () {
  yield* Effect.logDebug("d")
  yield* Effect.logInfo("i")
  yield* Effect.logWarning("w")
  yield* Effect.logError("e")
})

const levelsFor = (env: Record<string, string>) =>
  logged(env, all).pipe(Effect.map(({ lines }) => lines.map((line) => /level=(\w+)/.exec(line)?.[1])))

const fileIn = Effect.gen(function* () {
  return `${yield* tempDirectory("vibest-log-")}/vibestd.log`
})

describe.concurrent("Logging.layer", () => {
  it.live("appends logfmt lines with timestamp, level and one run id to the file, and prints nothing by default", () =>
    Effect.gen(function* () {
      const { lines, stderr } = yield* logged(
        {},
        Effect.logInfo("hello world", { "session.id": "s1" }).pipe(Effect.andThen(Effect.logInfo("b"))),
      )

      assert.match(lines[0]!, /^timestamp=\S+ level=INFO run=[0-9a-f]{8} message="hello world" session\.id=s1$/)
      assert.strictEqual(/run=(\S+)/.exec(lines[0]!)?.[1], /run=(\S+)/.exec(lines[1]!)?.[1])
      assert.deepStrictEqual(stderr, [])
    }).pipe(Effect.provide(Platform.services)),
  )

  it.live("VIBEST_PRINT_LOGS=1 also prints each line on stderr", () =>
    Effect.gen(function* () {
      const { lines, stderr } = yield* logged({ VIBEST_PRINT_LOGS: "1" }, Effect.logInfo("x"))
      assert.deepStrictEqual(stderr, lines)
    }).pipe(Effect.provide(Platform.services)),
  )

  it.live("cycles, causes and nested annotations stay on one escaped line", () =>
    Effect.gen(function* () {
      const cyclic: Cyclic = { name: "a" }
      cyclic.self = cyclic

      const { lines } = yield* logged(
        {},
        Effect.gen(function* () {
          yield* Effect.logInfo({ cyclic })
          yield* Effect.logError("failed", Cause.fail(new Error("boom\nsecond line")))
          yield* Effect.logInfo("x").pipe(Effect.annotateLogs({ plugin: { id: "a b", note: 'say "hi"' } }))
        }),
      )

      assert.strictEqual(lines.length, 3)
      assert.include(lines[0]!, "cyclic.self=[Circular]")
      assert.include(lines[1]!, "boom\\n")
      assert.include(lines[2]!, 'plugin.id="a b"')
      assert.include(lines[2]!, 'plugin.note="say \\"hi\\""')
    }).pipe(Effect.provide(Platform.services)),
  )

  it.live("VIBEST_LOG_LEVEL sets the threshold in any case; unset or invalid logs from Info", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* levelsFor({}), ["INFO", "WARN", "ERROR"])
      assert.deepStrictEqual(yield* levelsFor({ VIBEST_LOG_LEVEL: "loud" }), ["INFO", "WARN", "ERROR"])
      assert.deepStrictEqual(yield* levelsFor({ VIBEST_LOG_LEVEL: "DeBuG" }), ["DEBUG", "INFO", "WARN", "ERROR"])
      assert.deepStrictEqual(yield* levelsFor({ VIBEST_LOG_LEVEL: "error" }), ["ERROR"])
    }).pipe(Effect.provide(Platform.services)),
  )
})

describe.concurrent("Logging.trim", () => {
  it.live("lines logged while vibestd trims its log are all kept, each whole, after the trim", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fileIn
      const filler = `${"x".repeat(99)}\n`
      yield* fs.writeFileString(file, filler.repeat(Math.ceil((Logging.LOG_MAX_BYTES + 1) / filler.length)))
      const truncating = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()

      const gated = Layer.succeed(FileSystem.FileSystem, {
        ...fs,
        open: (target, options) =>
          fs.open(target, options).pipe(
            Effect.map((handle) =>
              options?.flag !== "r+"
                ? handle
                : Object.assign(Object.create(handle) as FileSystem.File, {
                    truncate: (length?: Parameters<FileSystem.File["truncate"]>[0]) =>
                      Deferred.succeed(truncating, undefined).pipe(
                        Effect.andThen(Deferred.await(release)),
                        Effect.andThen(handle.truncate(length)),
                      ),
                  }),
            ),
          ),
      })

      const written = fs.readFileString(file).pipe(
        Effect.map((text) => text.includes("during 19")),
        Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("20 millis") }),
        Effect.timeout("1 second"),
        Effect.ignore,
      )

      yield* Effect.gen(function* () {
        yield* Effect.logInfo("first")
        yield* Deferred.await(truncating)

        for (let i = 0; i < 20; i++) yield* Effect.logInfo(`during ${i}`)
        yield* written
        yield* Deferred.succeed(release, undefined)
      }).pipe(Effect.provide(Logging.layer(file).pipe(Layer.provide(gated))), Effect.scoped)

      const lines = (yield* fs.readFileString(file)).split("\n").filter((line) => line !== "")

      for (let i = 0; i < 20; i++)
        assert.lengthOf(
          lines.filter((line) => line.includes(`message="during ${i}"`)),
          1,
          `during ${i}`,
        )
      assert.isTrue(lines.every((line) => line === filler.trim() || line.startsWith("timestamp=")))
      assert.isAtMost(lines.length, Logging.LOG_KEEP_BYTES / filler.length + 21)
    }).pipe(Effect.provide(Platform.services)),
  )

  it.live("leaves a short file unchanged and keeps the tail of a long one from the next line", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const short = yield* fileIn
      yield* fs.writeFileString(short, "hello\n")
      yield* Logging.trim(short, { max: 100, keep: 40 })
      assert.strictEqual(yield* fs.readFileString(short), "hello\n")
      const long = yield* fileIn
      yield* fs.writeFileString(long, `HEAD\n${"X".repeat(50)}\nTAIL\n`)
      yield* Logging.trim(long, { max: 40, keep: 20 })
      assert.strictEqual(yield* fs.readFileString(long), "TAIL\n")
      assert.isFalse(yield* fs.exists(`${long}.trim`))
    }).pipe(Effect.provide(Platform.services)),
  )

  it.live("skips while another process holds the lock, and breaks a stale lock for the next round", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fileIn
      const text = `HEAD\n${"X".repeat(50)}\nTAIL\n`
      yield* fs.writeFileString(file, text)
      yield* fs.makeDirectory(`${file}.trim`)
      yield* Logging.trim(file, { max: 40, keep: 20 })
      assert.strictEqual(yield* fs.readFileString(file), text)
      const old = new Date(Date.now() - Logging.LOG_TRIM_LOCK_STALE_MS - 1000)
      yield* fs.utimes(`${file}.trim`, old, old)
      yield* Logging.trim(file, { max: 40, keep: 20 })
      assert.isFalse(yield* fs.exists(`${file}.trim`))
      yield* Logging.trim(file, { max: 40, keep: 20 })
      assert.strictEqual(yield* fs.readFileString(file), "TAIL\n")
    }).pipe(Effect.provide(Platform.services)),
  )
})
