import { ByteSize, Effect, FileSystem, Layer, Option, PlatformError, Stream } from "effect"

import { PlatformNode } from "../src/effect/platform.ts"

export const fileInfo = (mtime: number, size = 0): FileSystem.File.Info => ({
  type: "File",
  mtime: Option.some(new Date(mtime)),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 0n,
  ino: Option.none(),
  mode: 0o755,
  nlink: Option.none(),
  uid: Option.none(),
  gid: Option.none(),
  rdev: Option.none(),
  size: ByteSize.bytes(size),
  blksize: Option.none(),
  blocks: Option.none(),
})

const noFiles = FileSystem.makeNoop({})

export const pathsLayer = (paths: ReadonlyMap<string, number>, links: ReadonlyMap<string, string> = new Map()) =>
  Layer.mergeAll(
    FileSystem.layerNoop({
      exists: (path) => Effect.sync(() => paths.has(path)),
      realPath: (path) => Effect.sync(() => links.get(path) ?? path),
      stat: (path) =>
        Effect.suspend(() => {
          const mtime = paths.get(path)

          return mtime === undefined ? noFiles.stat(path) : Effect.succeed(fileInfo(mtime))
        }),
      makeDirectory: () => Effect.void,
    }),
    Layer.succeed(PlatformNode.FileExecutable, (path) => Effect.sync(() => paths.has(path))),
  )

export interface ReadRange {
  readonly from: number
  readonly to: number
}

export const textFiles = (textOf: (path: string) => string | undefined, reads: Array<ReadRange> = []) =>
  FileSystem.makeNoop({
    exists: (path) => Effect.sync(() => textOf(path) !== undefined),
    stat: (path) =>
      Effect.suspend(() => {
        const text = textOf(path)

        return text === undefined
          ? noFiles.stat(path)
          : Effect.succeed(fileInfo(0, new TextEncoder().encode(text).length))
      }),
    stream: (path, options) => {
      const text = textOf(path)

      if (text === undefined) return noFiles.stream(path)
      const from = Number(options?.offset) || 0

      return Stream.suspend(() => {
        const bytes = new TextEncoder().encode(text).subarray(from)
        const read = options?.bytesToRead === undefined ? bytes : bytes.subarray(0, Number(options.bytesToRead))
        reads.push({ from, to: from + read.length })

        return Stream.make(read)
      })
    },
  })

export const textFilesLayer = (...files: Parameters<typeof textFiles>) =>
  Layer.succeed(FileSystem.FileSystem, textFiles(...files))

const systemFailure = (
  _tag: "NotFound" | "PermissionDenied" | "BadResource",
  method: string,
  pathOrDescriptor: string,
) => PlatformError.systemError({ _tag, module: "FileSystem", method, pathOrDescriptor })

export interface VirtualFsSpec {
  readonly directories: ReadonlyArray<string>
  readonly files?: ReadonlyMap<string, number>
  readonly links?: ReadonlyMap<string, string>
  readonly unreadable?: ReadonlySet<string>
  readonly mounts?: ReadonlyMap<string, bigint>
  readonly notDirAsNotFound?: boolean
}

export const virtualFs = (spec: VirtualFsSpec) => {
  const dirs = new Set(spec.directories)
  const fileEntries = spec.files ?? new Map<string, number>()
  const linkEntries = spec.links ?? new Map<string, string>()
  const denied = spec.unreadable ?? new Set<string>()
  const mountEntries = [...(spec.mounts ?? [])].toSorted((a, b) => b[0].length - a[0].length)
  const childrenByParent = new Map<string, Array<FileSystem.DirectoryEntry>>()

  const addChild = (entryPath: string, type: FileSystem.File.Type) => {
    if (entryPath === "/") return
    const slash = entryPath.lastIndexOf("/")
    const parent = slash <= 0 ? "/" : entryPath.slice(0, slash)
    const name = entryPath.slice(slash + 1)
    const existing = childrenByParent.get(parent)

    if (existing === undefined) childrenByParent.set(parent, [{ name, type }])
    else if (!existing.some((entry) => entry.name === name)) existing.push({ name, type })
  }

  for (const link of linkEntries.keys()) addChild(link, "SymbolicLink")

  for (const dir of dirs) if (!linkEntries.has(dir)) addChild(dir, "Directory")

  for (const file of fileEntries.keys()) if (!linkEntries.has(file)) addChild(file, "File")

  const follow = (target: string) => {
    let current = target

    for (let hops = 0; hops < 8; hops++) {
      let moved = false

      for (const [link, dest] of linkEntries) {
        if (current === link || current.startsWith(`${link}/`)) {
          current = dest + current.slice(link.length)
          moved = true
          break
        }
      }

      if (!moved) break
    }

    return current
  }

  const hasFileAncestor = (target: string) => {
    let slash = target.lastIndexOf("/")

    while (slash > 0) {
      const ancestor = target.slice(0, slash)

      if (fileEntries.has(ancestor)) return true
      slash = ancestor.lastIndexOf("/")
    }

    return false
  }

  const devOf = (real: string): bigint => {
    for (const [mount, dev] of mountEntries) if (real === mount || real.startsWith(`${mount}/`)) return dev

    return 0n
  }

  const counts = { readDirectoryEntries: 0, stat: 0, exists: 0, realPath: 0 }
  const readDirs: Array<string> = []
  const existsPaths: Array<string> = []

  const reset = () => {
    counts.readDirectoryEntries = 0
    counts.stat = 0
    counts.exists = 0
    counts.realPath = 0
    readDirs.length = 0
    existsPaths.length = 0
  }

  const layer = FileSystem.layerNoop({
    readDirectoryEntries: (dir) =>
      Effect.suspend(() => {
        counts.readDirectoryEntries += 1
        readDirs.push(dir)
        const real = follow(dir)

        if (denied.has(dir) || denied.has(real))
          return Effect.fail(systemFailure("PermissionDenied", "readDirectoryEntries", dir))

        if (fileEntries.has(real)) return Effect.fail(systemFailure("BadResource", "readDirectoryEntries", dir))

        if (!dirs.has(real)) return Effect.fail(systemFailure("NotFound", "readDirectoryEntries", dir))

        return Effect.succeed(childrenByParent.get(real) ?? [])
      }),
    stat: (target) =>
      Effect.suspend(() => {
        counts.stat += 1
        const real = follow(target)

        if (denied.has(target) || denied.has(real))
          return Effect.fail(systemFailure("PermissionDenied", "stat", target))

        if (!spec.notDirAsNotFound && hasFileAncestor(real))
          return Effect.fail(systemFailure("BadResource", "stat", target))

        const mtime = fileEntries.get(real)

        if (mtime !== undefined) return Effect.succeed({ ...fileInfo(mtime), dev: devOf(real) })

        if (dirs.has(real)) return Effect.succeed({ ...fileInfo(0), type: "Directory", dev: devOf(real) })

        return Effect.fail(systemFailure("NotFound", "stat", target))
      }),
    exists: (target) =>
      Effect.suspend(() => {
        counts.exists += 1
        existsPaths.push(target)
        const real = follow(target)

        if (denied.has(target) || denied.has(real))
          return Effect.fail(systemFailure("PermissionDenied", "exists", target))

        return Effect.succeed(fileEntries.has(real) || dirs.has(real))
      }),
    realPath: (target) =>
      Effect.suspend(() => {
        counts.realPath += 1
        const real = follow(target)

        if (fileEntries.has(real) || dirs.has(real)) return Effect.succeed(real)

        return Effect.fail(systemFailure("NotFound", "realPath", target))
      }),
  })

  return { layer, counts, readDirs, existsPaths, reset }
}
