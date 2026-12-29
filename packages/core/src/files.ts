import { Forbidden } from "@vibest/schema/error"
import { DirectoryNotFound, DirectoryUnreadable, FileNotFound, Files as FilesSchema } from "@vibest/schema/files"
import { type PageRequest, type Paged, pageOf } from "@vibest/schema/page"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer, Option, Path, type PlatformError, Stream } from "effect"

import { PlatformNode } from "./effect/platform.ts"

export * as Files from "./files.ts"

const DIRECTORY_CONCURRENCY = 16

const nameOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" })

const compareNames = (a: string, b: string) => nameOrder.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)

export interface Opened {
  readonly size: number
  readonly modifiedAt: number | undefined
  readonly stream: (offset: number, length: number) => Stream.Stream<Uint8Array, PlatformError.PlatformError>
}

export interface DirectoryListing {
  readonly data: ReadonlyArray<FilesSchema.DirectoryEntry>
  readonly directory: string
  readonly userHome: string
}

export interface Interface {
  readonly read: (directory: string, file: string) => Effect.Effect<Opened, FileNotFound | Forbidden>
  readonly find: (
    directory: string,
    input: FilesSchema.Find,
    page: PageRequest,
  ) => Effect.Effect<Paged<FilesSchema.Entry>>
  readonly listDirectories: (
    directory?: string,
  ) => Effect.Effect<DirectoryListing, DirectoryNotFound | DirectoryUnreadable>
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
    const rawHome = yield* Config.String("HOME").pipe(Config.withDefault(""), Effect.orDie)

    const userHome =
      rawHome === "" ? "" : yield* fs.realPath(rawHome).pipe(Effect.orElseSucceed(() => path.resolve(rawHome)))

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

    const isFolder = (directory: string, entry: FileSystem.DirectoryEntry) => {
      if (entry.type === "Directory") return Effect.succeed(true)

      if (entry.type !== "SymbolicLink" && entry.type !== "Unknown") return Effect.succeed(false)

      return fs.stat(path.join(directory, entry.name)).pipe(
        Effect.map((info) => info.type === "Directory"),
        Effect.orElseSucceed(() => false),
      )
    }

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
      listDirectories: Effect.fn("Files.listDirectories")(function* (directory) {
        const target = directory === undefined ? userHome : path.resolve(directory)

        if (target === "") return yield* new DirectoryNotFound({ directory: "" })

        const entries = yield* fs.readDirectoryEntries(target).pipe(
          Effect.catchReason("PlatformError", "NotFound", () =>
            Effect.fail(new DirectoryNotFound({ directory: target })),
          ),
          Effect.catchReason("PlatformError", "BadResource", () =>
            Effect.fail(new DirectoryNotFound({ directory: target })),
          ),
          Effect.catchReason("PlatformError", "PermissionDenied", () =>
            Effect.fail(new DirectoryUnreadable({ directory: target })),
          ),
          Effect.catchTag("PlatformError", (e) => Effect.die(e)),
        )

        const inspected = yield* Effect.forEach(
          entries,
          (entry) =>
            Effect.gen(function* () {
              if (!(yield* isFolder(target, entry))) return undefined

              const repository = yield* fs
                .exists(path.join(target, entry.name, ".git"))
                .pipe(Effect.orElseSucceed(() => false))

              return { name: entry.name, repository } satisfies FilesSchema.DirectoryEntry
            }),
          { concurrency: DIRECTORY_CONCURRENCY },
        )

        const data = inspected
          .flatMap((entry) => (entry === undefined ? [] : [entry]))
          .toSorted((a, b) => compareNames(a.name, b.name))

        return { data, directory: target, userHome }
      }),
    })
  }),
)

export const node = LayerNode.make({ service: Service, layer, deps: [PlatformNode.fileSystem, PlatformNode.path] })
