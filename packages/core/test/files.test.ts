import { assert, describe, it } from "@effect/vitest"
import { fileInfo } from "@vibest/core/fakes/files"
import { Files } from "@vibest/core/files"
import { ByteSize, Effect, FileSystem, Layer, Path, type PlatformError, Stream } from "effect"

const ROOT = "/repo"

const tree = {
  files: new Map([
    ["/repo/notes.md", { text: "hello world", mtime: 2000 }],
    ["/repo/artifacts/b.md", { text: "bee", mtime: 3000 }],
    ["/repo/artifacts/a.md", { text: "a", mtime: 1000 }],
    ["/outside/secret.txt", { text: "secret", mtime: 1 }],
  ]),
  directories: new Set(["/repo", "/repo/artifacts", "/outside"]),
  links: new Map([["/repo/leak", "/outside"]]),
}

const noop = FileSystem.makeNoop({})

const followed = (path: string) => {
  for (const [link, target] of tree.links)
    if (path === link || path.startsWith(`${link}/`)) return target + path.slice(link.length)

  return path
}

const infoOf = (real: string): FileSystem.File.Info | undefined => {
  const file = tree.files.get(real)

  if (file !== undefined) return { ...fileInfo(file.mtime), size: ByteSize.bytes(file.text.length) }

  return tree.directories.has(real) ? { ...fileInfo(0), type: "Directory" } : undefined
}

const memory = FileSystem.layerNoop({
  realPath: (path): Effect.Effect<string, PlatformError.PlatformError> => {
    const real = followed(path)

    return tree.files.has(real) || tree.directories.has(real) ? Effect.succeed(real) : noop.realPath(path)
  },
  stat: (path): Effect.Effect<FileSystem.File.Info, PlatformError.PlatformError> => {
    const info = infoOf(followed(path))

    return info === undefined ? noop.stat(path) : Effect.succeed(info)
  },
  readDirectory: (path) =>
    Effect.succeed(
      [...tree.files.keys(), ...tree.directories, ...tree.links.keys()].flatMap((entry) =>
        entry.startsWith(`${path}/`) ? [entry.slice(path.length + 1)] : [],
      ),
    ),
  stream: (path, options) => {
    const text = tree.files.get(followed(path))?.text ?? ""
    const offset = Number(options?.offset) || 0
    const length = Number(options?.bytesToRead) || text.length

    return Stream.make(new TextEncoder().encode(text.slice(offset, offset + length)))
  },
})

const files = Files.layer.pipe(Layer.provide(Layer.merge(memory, Path.layer)))

const read = (file: string) => Effect.flatMap(Files.Service, (service) => service.read(ROOT, file))

const text = (opened: Files.Opened, offset: number, length: number) =>
  opened.stream(offset, length).pipe(Stream.decodeText, Stream.mkString)

describe("Files", () => {
  it.effect("reads a file inside the location, from any offset", () =>
    Effect.gen(function* () {
      const opened = yield* read("notes.md")

      assert.strictEqual(opened.size, 11)
      assert.strictEqual(opened.modifiedAt, 2000)
      assert.strictEqual(yield* text(opened, 6, 5), "world")
    }).pipe(Effect.provide(files)),
  )

  it.effect("refuses absolute paths, .. and symlinks that leave the location", () =>
    Effect.gen(function* () {
      for (const file of [
        "/outside/secret.txt",
        "../outside/secret.txt",
        "artifacts/../../outside/secret.txt",
        "leak/secret.txt",
      ])
        assert.strictEqual((yield* Effect.flip(read(file)))._tag, "Forbidden", file)
    }).pipe(Effect.provide(files)),
  )

  it.effect("a missing file or a folder is FileNotFound", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* Effect.flip(read("missing.md")))._tag, "FileNotFound")
      assert.strictEqual((yield* Effect.flip(read("artifacts")))._tag, "FileNotFound")
    }).pipe(Effect.provide(files)),
  )

  it.effect(
    "an empty query lists every entry by path with size and modifiedAt, without symlinks that leave; query and type narrow it",
    () =>
      Effect.gen(function* () {
        const service = yield* Files.Service
        const find = (input: Parameters<Files.Interface["find"]>[1]) => service.find(ROOT, input, { limit: 50 })

        const all = yield* find({})
        assert.deepStrictEqual(
          all.data.map((entry) => entry.path),
          ["artifacts", "artifacts/a.md", "artifacts/b.md", "notes.md"],
        )
        assert.isUndefined(all.next)
        assert.deepStrictEqual(all.data[2], { path: "artifacts/b.md", type: "file", size: 3, modifiedAt: 3000 })

        const artifacts = yield* find({ query: "ARTIFACTS/", type: "file" })
        assert.deepStrictEqual(
          artifacts.data.map((entry) => entry.path),
          ["artifacts/a.md", "artifacts/b.md"],
        )

        const folders = yield* find({ type: "directory" })
        assert.deepStrictEqual(
          folders.data.map((entry) => entry.path),
          ["artifacts"],
        )
      }).pipe(Effect.provide(files)),
  )

  it.effect("pages continue after the last path until every entry is listed", () =>
    Effect.gen(function* () {
      const service = yield* Files.Service

      const first = yield* service.find(ROOT, {}, { limit: 3 })
      assert.deepStrictEqual(
        first.data.map((entry) => entry.path),
        ["artifacts", "artifacts/a.md", "artifacts/b.md"],
      )
      assert.deepStrictEqual(first.next, ["artifacts/b.md"])

      const second = yield* service.find(ROOT, {}, { limit: 3, after: first.next })
      assert.deepStrictEqual(
        second.data.map((entry) => entry.path),
        ["notes.md"],
      )
      assert.isUndefined(second.next)
    }).pipe(Effect.provide(files)),
  )
})
