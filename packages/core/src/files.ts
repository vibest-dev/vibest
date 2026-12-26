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
        const [root, resolved] = yield* Effect.all([real(directory, file), real(target, file)], { concurrency: 2 })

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

        const [root, rootLstat, names] = yield* Effect.all(
          [
            fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory)),
            fs.lstat(directory).pipe(Effect.option),
            fs
              .readDirectory(directory, { recursive: true })
              .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])),
          ],
          { concurrency: 3 },
        )

        const hasLstat = Option.isSome(rootLstat)

        const candidates: Array<string> = []

        for (const raw of names) {
          const name = path.sep === "/" ? raw : raw.split(path.sep).join("/")

          if ((query === "" || name.toLowerCase().includes(query)) && (after === undefined || name > after)) {
            candidates.push(name)
          }
        }

        candidates.sort()

        const parentCache = new Map<string, string | undefined>([["", root]])

        const resolveParent = (relDir: string): Effect.Effect<string | undefined> => {
          if (parentCache.has(relDir)) return Effect.succeed(parentCache.get(relDir))

          return fs.realPath(path.join(directory, relDir)).pipe(
            Effect.map((resolved) => (inside(root, resolved) ? resolved : undefined)),
            Effect.orElseSucceed(() => undefined),
            Effect.tap((resolved) => Effect.sync(() => void parentCache.set(relDir, resolved))),
          )
        }

        const inspect = (name: string): Effect.Effect<FilesSchema.Entry | undefined> =>
          Effect.gen(function* () {
            const slash = name.lastIndexOf("/")
            const relDir = slash === -1 ? "" : name.slice(0, slash)
            const base = slash === -1 ? name : name.slice(slash + 1)
            const parentReal = yield* resolveParent(relDir)

            if (parentReal === undefined) return undefined
            const full = path.join(parentReal, base)
            let info: FileSystem.File.Info

            if (hasLstat) {
              const linfo = yield* fs.lstat(full).pipe(Effect.option)

              if (Option.isNone(linfo)) return undefined

              if (linfo.value.type === "SymbolicLink") {
                const resolved = yield* fs.realPath(path.join(directory, name)).pipe(Effect.option)

                if (Option.isNone(resolved) || !inside(root, resolved.value)) return undefined
                const targetInfo = yield* fs.stat(resolved.value).pipe(Effect.option)

                if (Option.isNone(targetInfo)) return undefined
                info = targetInfo.value
              } else {
                if (!inside(root, full)) return undefined
                info = linfo.value
              }
            } else {
              const resolved = yield* fs.realPath(path.join(directory, name)).pipe(Effect.option)

              if (Option.isNone(resolved) || !inside(root, resolved.value)) return undefined
              const targetInfo = yield* fs.stat(resolved.value).pipe(Effect.option)

              if (Option.isNone(targetInfo)) return undefined
              info = targetInfo.value
            }

            const type = ENTRY_TYPES[info.type]

            if (type === undefined || (input.type !== undefined && input.type !== type)) return undefined

            return {
              path: name,
              type,
              size: Number(info.size),
              modifiedAt: Option.getOrUndefined(info.mtime)?.getTime() ?? 0,
            }
          })

        const needed = page.limit + 1
        const found: Array<FilesSchema.Entry> = []
        const batchSize = Math.max(needed, 16)

        for (let offset = 0; offset < candidates.length && found.length < needed; offset += batchSize) {
          const batch = candidates.slice(offset, offset + batchSize)
          const missingParents = new Set<string>()

          for (const name of batch) {
            const slash = name.lastIndexOf("/")
            const relDir = slash === -1 ? "" : name.slice(0, slash)

            if (!parentCache.has(relDir)) missingParents.add(relDir)
          }

          if (missingParents.size > 0) {
            yield* Effect.forEach(missingParents, resolveParent, { concurrency: 16, discard: true })
          }

          const inspected = yield* Effect.forEach(batch, inspect, { concurrency: 16 })

          for (const entry of inspected) {
            if (entry === undefined) continue
            found.push(entry)

            if (found.length >= needed) break
          }
        }

        return pageOf(found, page.limit, (entry) => [entry.path])
      }),
    })
  }),
)

export const node = LayerNode.make({ service: Service, layer, deps: [PlatformNode.fileSystem, PlatformNode.path] })
