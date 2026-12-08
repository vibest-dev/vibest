import {
  Clock,
  Config,
  Context,
  Duration,
  Effect,
  FileSystem,
  Formatter,
  Layer,
  Logger,
  Option,
  Path,
  Predicate,
  Queue,
  Random,
  References,
  Stream,
} from "effect"

export const LogRedaction = Context.Reference<(line: string) => string>("vibest/LogRedaction", {
  defaultValue: () => (line) => line,
})

export * as Logging from "./logging.ts"

export const LOG_MAX_BYTES = 10 * 1024 * 1024
export const LOG_KEEP_BYTES = 5 * 1024 * 1024
export const LOG_TRIM_INTERVAL = Duration.hours(1)
export const LOG_TRIM_LOCK_STALE_MS = 5 * 60 * 1000
const LOG_TRIM_CHUNK = 64 * 1024

const logfmt = (run: string) =>
  Logger.map(Logger.formatStructured, (output) => {
    const messages = Array.isArray(output.message) ? output.message : [output.message]

    return [
      ["timestamp", output.timestamp],
      ["level", output.level],
      ["run", run],
      ...messages.flatMap((value) => {
        const record = plainRecord(value)

        return record === undefined ? [["message", value] as const] : flatten(record)
      }),
      ...(output.cause === undefined ? [] : [["cause", output.cause] as const]),
      ...flatten(output.spans),
      ...flatten(output.annotations),
    ]
      .map(([key, value]) => `${key}=${format(value)}`)
      .join(" ")
  })

const formatter = (run: string) => {
  const format = logfmt(run)

  return Logger.make((options) => options.fiber.getRef(LogRedaction)(format.log(options)))
}

const plainPrototypes: ReadonlySet<object | null> = new Set([Object.prototype, null])

const plainRecord = <A>(value: A) =>
  Predicate.isObject(value) && plainPrototypes.has(Object.getPrototypeOf(value)) ? value : undefined

function flatten<V>(
  input: { readonly [key: string]: V },
  prefix = "",
  seen = new WeakSet<object>(),
): Array<readonly [string, unknown]> {
  if (seen.has(input)) return [[prefix, "[Circular]"]]
  seen.add(input)
  const entries = Object.entries(input)

  if (entries.length === 0 && prefix) return [[prefix, input]]

  return entries.flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    const record = plainRecord(value)

    return record === undefined ? [[path, value] as const] : flatten(record, path, seen)
  })
}

function format<A>(input: A) {
  const value = Predicate.isString(input) ? input : Formatter.format(input)

  return /^[^\s="\\]+$/.test(value) ? value : JSON.stringify(value)
}

export const fileLogger = (target: string, run: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    yield* fs.makeDirectory(path.dirname(target), { recursive: true })
    const file = yield* fs.open(target, { flag: "a" })
    const lines = yield* Queue.unbounded<string>()
    const encoder = new TextEncoder()

    const write = (batch: ReadonlyArray<string>) =>
      batch.length === 0 ? Effect.void : file.writeAll(encoder.encode(batch.join("\n") + "\n")).pipe(Effect.ignore)

    const interval = Duration.toMillis(LOG_TRIM_INTERVAL)

    const writeFrom = (due: number): Effect.Effect<never, never, FileSystem.FileSystem> =>
      Effect.gen(function* () {
        const batch = yield* Queue.takeAll(lines)
        const now = yield* Clock.currentTimeMillis
        const trimming = now >= due

        yield* Effect.uninterruptible(
          (trimming ? trim(target).pipe(Effect.ignore) : Effect.void).pipe(Effect.andThen(write(batch))),
        )

        return trimming ? now + interval : due
      }).pipe(Effect.flatMap(writeFrom))

    yield* Effect.addFinalizer(() => Queue.clear(lines).pipe(Effect.flatMap(write), Effect.ignore))
    yield* writeFrom(yield* Clock.currentTimeMillis).pipe(Effect.forkScoped)

    const format = formatter(run)

    const logger = Logger.make((options) => {
      Queue.offerUnsafe(lines, format.log(options))
    })

    return logger
  })

export const trim = Effect.fn("Logging.trim")(function* (
  target: string,
  limits: { readonly max?: number; readonly keep?: number } = {},
) {
  const max = limits.max ?? LOG_MAX_BYTES
  const keep = limits.keep ?? LOG_KEEP_BYTES
  const fs = yield* FileSystem.FileSystem
  const lock = `${target}.trim`

  const acquired = yield* Effect.acquireRelease(
    fs.makeDirectory(lock).pipe(
      Effect.as(true),
      Effect.catchReason("PlatformError", "AlreadyExists", () => breakStaleLock(fs, lock)),
    ),
    (held) => (held ? fs.remove(lock, { recursive: true }).pipe(Effect.ignore) : Effect.void),
  )

  if (!acquired) return
  const size = Number((yield* fs.stat(target)).size)

  if (size <= max) return
  const handle = yield* fs.open(target, { flag: "r+" })
  const start = yield* lineStart(handle, size - keep)
  yield* handle.seek(0n, "start")

  const written = yield* fs.stream(target, { offset: start, chunkSize: LOG_TRIM_CHUNK }).pipe(
    Stream.runFoldEffect(
      () => 0,
      (total, chunk) => handle.writeAll(chunk).pipe(Effect.as(total + chunk.length)),
    ),
  )

  yield* handle.truncate(written)
}, Effect.scoped)

const breakStaleLock = (fs: FileSystem.FileSystem, lock: string) =>
  Effect.gen(function* () {
    const info = yield* fs.stat(lock).pipe(Effect.option)
    const modified = Option.flatMap(info, (value) => value.mtime)

    if (Option.isNone(modified)) return false

    if (Date.now() - modified.value.getTime() < LOG_TRIM_LOCK_STALE_MS) return false
    yield* fs.remove(lock, { recursive: true }).pipe(Effect.ignore)

    return false
  })

const lineStart = (handle: FileSystem.File, from: number) =>
  Effect.gen(function* () {
    let cursor = from

    while (true) {
      yield* handle.seek(BigInt(cursor), "start")
      const chunk = yield* handle.readAlloc(LOG_TRIM_CHUNK)

      if (Option.isNone(chunk)) return cursor
      const newline = chunk.value.indexOf(10)

      if (newline !== -1) return cursor + newline + 1
      cursor += chunk.value.length
    }
  })

const levels = { DEBUG: "Debug", INFO: "Info", WARN: "Warn", ERROR: "Error" } as const

const levelNamed = new Map(Object.entries(levels))

const minimumLogLevel = Layer.effect(
  References.MinimumLogLevel,
  Config.option(Config.String("VIBEST_LOG_LEVEL")).pipe(
    Effect.map((value) => levelNamed.get(Option.getOrElse(value, () => "").toUpperCase()) ?? levels.INFO),
    Effect.orElseSucceed(() => levels.INFO),
  ),
)

const printsLogs = Config.String("VIBEST_PRINT_LOGS").pipe(
  Config.withDefault(""),
  Effect.map((value) => value === "1"),
  Effect.orElseSucceed(() => false),
)

export const layer = (target: string) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const run = (yield* Random.nextIntBetween(0, 0xffffffff)).toString(16).padStart(8, "0")
      const stderrLogger = (yield* printsLogs) ? [Logger.withConsoleError(formatter(run))] : []
      const loggers = Logger.layer([fileLogger(target, run), ...stderrLogger], { mergeWithExisting: false })

      return Layer.mergeAll(loggers.pipe(Layer.orDie), minimumLogLevel)
    }),
  )
