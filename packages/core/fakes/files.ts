import { ByteSize, Effect, FileSystem, Layer, Option, Stream } from "effect"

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
