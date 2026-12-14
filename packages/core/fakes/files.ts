import { ByteSize, Effect, FileSystem, Option } from "effect"

export const fileInfo = (mtime: number): FileSystem.File.Info => ({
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
  size: ByteSize.bytes(0),
  blksize: Option.none(),
  blocks: Option.none(),
})

const noFiles = FileSystem.makeNoop({})

export const pathsLayer = (paths: ReadonlyMap<string, number>) =>
  FileSystem.layerNoop({
    exists: (path) => Effect.sync(() => paths.has(path)),
    stat: (path) =>
      Effect.suspend(() => {
        const mtime = paths.get(path)

        return mtime === undefined ? noFiles.stat(path) : Effect.succeed(fileInfo(mtime))
      }),
    makeDirectory: () => Effect.void,
  })
