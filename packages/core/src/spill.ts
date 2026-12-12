import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Duration, Effect, FiberSet, FileSystem, Layer, Option, Path, Predicate } from "effect"

import { PlatformNode } from "./effect/platform.ts"
import { PrivateFile } from "./effect/private-file.ts"
import { Secret } from "./secret/secret.ts"

export * as Spill from "./spill.ts"

export const RETENTION = Duration.days(7)
const RETENTION_MS = Duration.toMillis(RETENTION)
const CLEANUP_INTERVAL_MS = Duration.toMillis(Duration.hours(1))
const CLEANUP_CONCURRENCY = 8
const LABEL_LIMIT = 64
const SPILLED = /^spill_[0-9a-f]{11,}_[0-9a-z]{8}_/

export interface Media {
  readonly bytes: Uint8Array
  readonly mimeType: string
}

export interface Input {
  readonly projectId: string | undefined
  readonly label: string
  readonly extension: string
  readonly sessionId?: string | undefined
  readonly content: string | Media
  readonly name?: string | undefined
}

export interface Saved {
  readonly file: string
  readonly failure: string | undefined
}

export interface Interface {
  readonly save: (input: Input) => Effect.Effect<Saved>
  readonly cleanup: (directory: string) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Spill") {}

export const baseMime = (mimeType: string) => mimeType.split(";")[0]?.trim().toLowerCase() ?? ""

const TEXT_MIME = /^text\/|[+/](json|xml|yaml|javascript)$/

const CHARSET = /;\s*charset\s*=\s*"?([^";\s]+)/i

const UTF8_BOM = [0xef, 0xbb, 0xbf]

const encoder = new TextEncoder()

const decoder = new TextDecoder()

const strictUtf8 = (bytes: Uint8Array) => {
  const text = (UTF8_BOM.every((byte, index) => bytes[index] === byte) ? "\u{FEFF}" : "") + decoder.decode(bytes)
  const again = encoder.encode(text)

  return again.length === bytes.length && again.every((byte, index) => byte === bytes[index]) ? text : undefined
}

const textOf = (media: Media) =>
  /^utf-?8$/i.test(CHARSET.exec(media.mimeType)?.[1] ?? "utf-8") ? strictUtf8(media.bytes) : undefined

const NOT_CHECKABLE = "only UTF-8 text can be checked for stored secrets"

const sanitize = (value: string): string =>
  value
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .slice(0, LABEL_LIMIT)
    .replace(/^-+|-+$/g, "") || "output"

const fileName = (now: number, input: Input) =>
  `spill_${input.name ?? `${now.toString(16)}_${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`}_${sanitize(input.label)}${input.extension}`

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const secrets = yield* Secret.Service
    const layout = yield* Layout
    const sweeps = yield* FiberSet.makeRuntime<never, void, never>()
    const directories = new Set<string>()
    const state = { lastCleanupAt: yield* Clock.currentTimeMillis }

    const sweep = Effect.fn("Spill.sweep")(function* (directory: string) {
      const entries = yield* fs.readDirectory(directory).pipe(
        Effect.map((items) => items.filter((entry) => SPILLED.test(entry))),
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
      )

      const cutoff = (yield* Clock.currentTimeMillis) - RETENTION_MS

      yield* Effect.forEach(
        entries,
        (entry) =>
          Effect.gen(function* () {
            const file = path.join(directory, entry)
            const info = yield* fs.stat(file)

            if (Option.isSome(info.mtime) && info.mtime.value.getTime() < cutoff)
              yield* fs.remove(file, { force: true })
          }).pipe(Effect.ignore),
        { concurrency: CLEANUP_CONCURRENCY, discard: true },
      )
    })

    const cleanup = Effect.fn("Spill.cleanup")(function* (directory: string) {
      directories.add(directory)
      yield* sweep(directory)
    })

    const scheduleCleanup = Effect.fn("Spill.scheduleCleanup")(function* (directory: string) {
      if (!directories.has(directory)) {
        sweeps(cleanup(directory))

        return
      }

      const now = yield* Clock.currentTimeMillis

      if (now - state.lastCleanupAt < CLEANUP_INTERVAL_MS) return
      state.lastCleanupAt = now
      sweeps(Effect.forEach([...directories], sweep, { discard: true }))
    })

    const redacted = (content: string | Media) => {
      if (Predicate.isString(content)) return secrets.redactJson(content)

      if (!TEXT_MIME.test(baseMime(content.mimeType))) return content.bytes

      const text = textOf(content)

      return text === undefined ? undefined : encoder.encode(secrets.redactJson(text))
    }

    const save = Effect.fn("Spill.save")(function* (input: Input): Effect.fn.Return<Saved> {
      const directory =
        input.projectId === undefined
          ? layout.toolOutput
          : path.join(layout.scratchpadDir(input.projectId), input.sessionId ?? "")

      const file = path.join(directory, fileName(yield* Clock.currentTimeMillis, input))
      const content = redacted(input.content)

      if (content === undefined) return { file, failure: NOT_CHECKABLE }

      const failure = yield* PrivateFile.writePrivateAtomic(fs, path, file, content).pipe(
        Effect.as(undefined),
        Effect.catch((error) =>
          Effect.logWarning("could not write the spill file; delivering inline", { file, error: error.message }).pipe(
            Effect.as(error.message),
          ),
        ),
      )

      yield* scheduleCleanup(directory)

      return { file, failure }
    })

    return Service.of({ save, cleanup })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Secret.node, PlatformNode.fileSystem, PlatformNode.path, PlatformNode.layout],
})
