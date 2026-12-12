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

export interface Input {
  readonly projectId: string | undefined
  readonly label: string
  readonly extension: string
  readonly content: string | Uint8Array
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

const sanitize = (value: string): string =>
  value
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .slice(0, LABEL_LIMIT)
    .replace(/^-+|-+$/g, "") || "output"

const fileName = (now: number, label: string, extension: string) =>
  `spill_${now.toString(16)}_${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}_${sanitize(label)}${extension}`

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

    const save = Effect.fn("Spill.save")(function* (input: Input): Effect.fn.Return<Saved> {
      const directory = input.projectId === undefined ? layout.toolOutput : layout.scratchpadDir(input.projectId)
      const file = path.join(directory, fileName(yield* Clock.currentTimeMillis, input.label, input.extension))
      const content = Predicate.isString(input.content) ? secrets.redact(input.content) : input.content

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
