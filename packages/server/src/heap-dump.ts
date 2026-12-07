import { PlatformNode } from "@vibest/core/effect/platform"
import { InvalidRequestError, UnknownError } from "@vibest/protocol/errors"
import { messageOf } from "@vibest/schema/error"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, FileSystem, Layer, Path, Semaphore } from "effect"

export * as HeapDump from "./heap-dump.ts"

export class Snapshot extends Context.Service<Snapshot, () => string>()("vibest/HeapSnapshot") {}

export const snapshotNode = LayerNode.unbound(Snapshot)

export interface Interface {
  readonly write: (
    file: string | undefined,
  ) => Effect.Effect<{ readonly path: string }, InvalidRequestError | UnknownError>
}

export class Service extends Context.Service<Service, Interface>()("vibest/HeapDump") {}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const snapshot = yield* Snapshot
  const lock = yield* Semaphore.make(1)

  const target = Effect.fn("HeapDump.target")(function* (file: string | undefined) {
    if (file !== undefined) {
      if (!path.isAbsolute(file))
        return yield* new InvalidRequestError({ message: `${file} is not an absolute path`, field: "path" })

      return file
    }

    const dir = path.join(layout.home, "heap")
    yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 })
    const time = new Date(yield* Clock.currentTimeMillis).toISOString().replace(/[:.]/g, "")

    return path.join(dir, `vibestd-${time}.heapsnapshot`)
  })

  const write = Effect.fn("HeapDump.write")(function* (file: string | undefined) {
    const out = yield* target(file)
    yield* fs.writeFileString(out, snapshot(), { flag: "wx", mode: 0o600 }).pipe(
      Effect.catchReason("PlatformError", "AlreadyExists", () =>
        Effect.fail(
          new InvalidRequestError({
            message: `${out} already exists; a heap snapshot never overwrites a file. Give another path, or delete that file`,
            field: "path",
          }),
        ),
      ),
    )
    yield* Effect.logInfo("heap snapshot written", { path: out })

    return { path: out }
  })

  return Service.of({
    write: (file) =>
      lock
        .withPermit(write(file))
        .pipe(
          Effect.catchTag("PlatformError", (cause) =>
            Effect.fail(new UnknownError({ message: `heap snapshot not written: ${messageOf(cause)}` })),
          ),
        ),
  })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [snapshotNode, PlatformNode.fileSystem, PlatformNode.path, PlatformNode.layout],
})
