import { Forbidden } from "@vibest/schema/error"
import { FileNotFound, Files as FilesSchema } from "@vibest/schema/files"
import { type PageRequest, type Paged, pageOf } from "@vibest/schema/page"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Option, Path, type PlatformError, Stream } from "effect"

import { PlatformNode } from "./effect/platform.ts"

export * as Files from "./files.ts"

export interface Opened {
  readonly size: number
  readonly modifiedAt: number | undefined
  readonly stream: (offset: number, length: number) => Stream.Stream<Uint8Array, PlatformError.PlatformError>
}

export interface Interface {
  readonly read: (directory: string, file: string) => Effect.Effect<Opened, FileNotFound | Forbidden>
  readonly find: (
    directory: string,
    input: FilesSchema.Find,
    page: PageRequest,
  ) => Effect.Effect<Paged<FilesSchema.Entry>>
}

const ENTRY_TYPES: Partial<Record<FileSystem.File.Type, FilesSchema.Entry["type"]>> = {
  File: "file",
  Directory: "directory",
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Files") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const inside = (root: string, target: string) => {
      const relative = path.relative(root, target)

      return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative)
    }

    const escapes = (file: string) =>
      new Forbidden({ method: "fs.read", message: `${file} is not inside the location; give a path relative to it` })

    const real = (target: string, file: string) =>
      fs.realPath(target).pipe(
        Effect.catchReason("PlatformError", "NotFound", () => Effect.fail(new FileNotFound({ path: file }))),
        Effect.catchTag("PlatformError", (e) => Effect.die(e)),
      )

    return Service.of({
      read: Effect.fn("Files.read")(function* (directory, file) {
        const target = path.resolve(directory, file)

        if (path.isAbsolute(file) || !inside(directory, target)) return yield* escapes(file)
        const root = yield* real(directory, file)
        const resolved = yield* real(target, file)

        if (!inside(root, resolved)) return yield* escapes(file)
        const info = yield* fs.stat(resolved).pipe(Effect.orDie)

        if (info.type !== "File") return yield* new FileNotFound({ path: file })

        return {
          size: Number(info.size),
          modifiedAt: Option.getOrUndefined(info.mtime)?.getTime(),
          stream: (offset, length) => fs.stream(resolved, { offset, bytesToRead: length }),
        }
      }),
      find: Effect.fn("Files.find")(function* (directory, input, page) {
        const query = input.query?.toLowerCase() ?? ""
        const after = page.after === undefined ? undefined : String(page.after[0])
        const root = yield* fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory))

        const names = yield* fs
          .readDirectory(directory, { recursive: true })
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))

        const candidates = names
          .map((name) => name.split(path.sep).join("/"))
          .filter((name) => name.toLowerCase().includes(query) && (after === undefined || name > after))
          .toSorted()

        const found: Array<FilesSchema.Entry> = []

        for (const name of candidates) {
          if (found.length > page.limit) break
          const resolved = yield* fs.realPath(path.join(directory, name)).pipe(Effect.option)

          if (Option.isNone(resolved) || !inside(root, resolved.value)) continue
          const info = yield* fs.stat(resolved.value).pipe(Effect.option)

          if (Option.isNone(info)) continue
          const type = ENTRY_TYPES[info.value.type]

          if (type === undefined || (input.type !== undefined && input.type !== type)) continue
          found.push({
            path: name,
            type,
            size: Number(info.value.size),
            modifiedAt: Option.getOrUndefined(info.value.mtime)?.getTime() ?? 0,
          })
        }

        return pageOf(found, page.limit, (entry) => [entry.path])
      }),
    })
  }),
)

export const node = LayerNode.make({ service: Service, layer, deps: [PlatformNode.fileSystem, PlatformNode.path] })
