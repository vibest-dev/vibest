import { PlatformNode } from "@vibest/core/effect/platform"
import { HeapSnapshotExists, HeapSnapshotUnwritable, InvalidRequestError } from "@vibest/protocol/errors"
import { messageOf } from "@vibest/schema/error"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, FileSystem, Layer, Path, Semaphore } from "effect"
import type { PlatformError } from "effect/PlatformError"

export * as HeapDump from "./heap-dump.ts"

export class Snapshot extends Context.Service<Snapshot, () => string>()("vibest/HeapSnapshot") {}

export const snapshotNode = LayerNode.unbound(Snapshot)

export type Failure = InvalidRequestError | HeapSnapshotExists | HeapSnapshotUnwritable

export interface Interface {
  readonly write: (file: string | undefined) => Effect.Effect<{ readonly path: string }, Failure>
}

export class Service extends Context.Service<Service, Interface>()("vibest/HeapDump") {}

const unwritable = (path: string, cause: string) =>
  new HeapSnapshotUnwritable({ path, cause, message: `heap snapshot not written to ${path}: ${cause}` })

const failedAt = (path: string) => (error: PlatformError) => Effect.fail(unwritable(path, messageOf(error)))

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const snapshot = yield* Snapshot
  const lock = yield* Semaphore.make(1)

  const folder = Effect.fn("HeapDump.folder")(function* () {
    const dir = path.join(layout.home, "heap")
    yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 })

    const linked = yield* fs.readLink(dir).pipe(
      Effect.as(true),
      Effect.catchTag("PlatformError", () => Effect.succeed(false)),
    )

    if (linked)
      return yield* unwritable(
        dir,
        "the heap folder is a symbolic link; vibestd writes snapshots only into a real folder",
      )
    yield* fs.chmod(dir, 0o700)

    return dir
  })

  const target = Effect.fn("HeapDump.target")(function* (file: string | undefined) {
    if (file !== undefined) {
      if (!path.isAbsolute(file))
        return yield* new InvalidRequestError({ message: `${file} is not an absolute path`, field: "path" })

      return file
    }

    const dir = yield* folder().pipe(Effect.catchTag("PlatformError", failedAt(path.join(layout.home, "heap"))))
    const time = new Date(yield* Clock.currentTimeMillis).toISOString().replace(/[:.]/g, "")

    return path.join(dir, `vibestd-${time}.heapsnapshot`)
  })

  const write = Effect.fn("HeapDump.write")(function* (file: string | undefined) {
    const out = yield* target(file)
    yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fs.open(out, { flag: "wx", mode: 0o600 })
        yield* handle.writeAll(new TextEncoder().encode(snapshot()))
      }),
    ).pipe(
      Effect.catchReason("PlatformError", "AlreadyExists", () =>
        Effect.fail(
          new HeapSnapshotExists({
            path: out,
            message: `${out} already exists; a heap snapshot never overwrites a file. Give another path, or delete that file`,
          }),
        ),
      ),
      Effect.catchTag("PlatformError", failedAt(out)),
    )
    yield* Effect.logInfo("heap snapshot written", { path: out })

    return { path: out }
  })

  return Service.of({ write: (file) => lock.withPermit(write(file)) })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [snapshotNode, PlatformNode.fileSystem, PlatformNode.path, PlatformNode.layout],
})
