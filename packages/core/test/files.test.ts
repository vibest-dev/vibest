import { assert, describe, it } from "@effect/vitest"
import { fileInfo } from "@vibest/core/fakes/files"
import { Files } from "@vibest/core/files"
import { ByteSize, ConfigProvider, Effect, FileSystem, Layer, Path, PlatformError, Stream } from "effect"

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

const systemFailure = (
  _tag: "NotFound" | "PermissionDenied" | "BadResource",
  method: string,
  pathOrDescriptor: string,
) => PlatformError.systemError({ _tag, module: "FileSystem", method, pathOrDescriptor })

const makeVirtualFs = (spec: {
  readonly directories: ReadonlyArray<string>
  readonly files?: ReadonlyMap<string, number>
  readonly links?: ReadonlyMap<string, string>
  readonly unreadable?: ReadonlySet<string>
}) => {
  const dirs = new Set(spec.directories)
  const fileEntries = spec.files ?? new Map<string, number>()
  const linkEntries = spec.links ?? new Map<string, string>()
  const denied = spec.unreadable ?? new Set<string>()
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

        const mtime = fileEntries.get(real)

        if (mtime !== undefined) return Effect.succeed(fileInfo(mtime))

        if (dirs.has(real)) return Effect.succeed({ ...fileInfo(0), type: "Directory" })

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

const directoryService = (fsLayer: Layer.Layer<FileSystem.FileSystem>, home = "/Users/mira") =>
  Files.layer.pipe(
    Layer.provide(
      Layer.mergeAll(fsLayer, Path.layer, ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: home }))),
    ),
  )

describe("Files.listDirectories", () => {
  it.effect(
    "lists hidden folders, links to folders and repositories sorted by name without files, defaulting to home and reading only the asked folder",
    () => {
      const vfs = makeVirtualFs({
        directories: [
          "/",
          "/Users",
          "/Users/mira",
          "/Users/mira/.config",
          "/Users/mira/.dotfiles",
          "/Users/mira/.dotfiles/.git",
          "/Users/mira/books",
          "/Users/mira/code",
          "/Users/mira/code/atlas",
          "/Users/mira/code/atlas/.git",
          "/Users/mira/Desktop",
          "/Users/mira/worktree",
          "/Volumes",
          "/Volumes/SSD",
          "/Volumes/SSD/kiln",
          "/Volumes/SSD/kiln/.git",
          "/Volumes/SSD/wt",
        ],
        files: new Map([
          ["/Users/mira/notes.txt", 1000],
          ["/Users/mira/worktree/.git", 1000],
          ["/Volumes/SSD/wt/.git", 1000],
          ["/Volumes/SSD/readme.md", 1000],
        ]),
        links: new Map([
          ["/Users/mira/link-to-repo", "/Volumes/SSD/kiln"],
          ["/Users/mira/link-to-wt", "/Volumes/SSD/wt"],
          ["/Users/mira/link-to-file", "/Volumes/SSD/readme.md"],
          ["/Users/mira/broken-link", "/Volumes/SSD/missing"],
        ]),
      })

      return Effect.gen(function* () {
        const service = yield* Files.Service
        vfs.reset()
        const listed = yield* service.listDirectories()

        assert.strictEqual(listed.directory, "/Users/mira")
        assert.strictEqual(listed.userHome, "/Users/mira")
        assert.deepStrictEqual(listed.data, [
          { name: ".config", repository: false },
          { name: ".dotfiles", repository: true },
          { name: "books", repository: false },
          { name: "code", repository: false },
          { name: "Desktop", repository: false },
          { name: "link-to-repo", repository: true },
          { name: "link-to-wt", repository: true },
          { name: "worktree", repository: true },
        ])
        assert.deepStrictEqual(vfs.readDirs, ["/Users/mira"])
        assert.isTrue(vfs.existsPaths.every((checked) => checked.endsWith("/.git")))
        assert.strictEqual(vfs.existsPaths.length, 8)

        vfs.reset()
        const nested = yield* service.listDirectories("/Users/mira/code/")

        assert.strictEqual(nested.directory, "/Users/mira/code")
        assert.strictEqual(nested.userHome, "/Users/mira")
        assert.deepStrictEqual(nested.data, [{ name: "atlas", repository: true }])
        assert.deepStrictEqual(vfs.readDirs, ["/Users/mira/code"])
      }).pipe(Effect.provide(directoryService(vfs.layer)))
    },
  )

  it.effect("returns DirectoryNotFound for missing folders and files, and DirectoryUnreadable when denied", () => {
    const vfs = makeVirtualFs({
      directories: ["/", "/Users", "/Users/mira", "/Users/mira/Documents"],
      files: new Map([["/Users/mira/todo.txt", 1000]]),
      unreadable: new Set(["/Users/mira/Documents"]),
    })

    return Effect.gen(function* () {
      const service = yield* Files.Service

      const missing = yield* Effect.flip(service.listDirectories("/Users/mira/gone"))
      assert.strictEqual(missing._tag, "DirectoryNotFound")
      assert.strictEqual(missing.directory, "/Users/mira/gone")
      assert.strictEqual(missing.message, "There is no folder /Users/mira/gone")

      const notFolder = yield* Effect.flip(service.listDirectories("/Users/mira/todo.txt"))
      assert.strictEqual(notFolder._tag, "DirectoryNotFound")
      assert.strictEqual(notFolder.directory, "/Users/mira/todo.txt")

      const denied = yield* Effect.flip(service.listDirectories("/Users/mira/Documents"))
      assert.strictEqual(denied._tag, "DirectoryUnreadable")
      assert.strictEqual(denied.directory, "/Users/mira/Documents")
      assert.strictEqual(denied.message, "Vibest may not read /Users/mira/Documents")
      assert.strictEqual(denied.actionBy, "user")
    }).pipe(Effect.provide(directoryService(vfs.layer)))
  })

  it.effect("costs one directory read plus one .git check per child folder for 300 folders and ignores files", () => {
    const directories = ["/", "/Users", "/Users/mira", "/Users/mira/big"]
    const files = new Map<string, number>()

    for (let i = 0; i < 300; i++) {
      const folder = `/Users/mira/big/folder-${String(i).padStart(3, "0")}`
      directories.push(folder)

      if (i % 2 === 0) directories.push(`${folder}/.git`)
    }

    for (let i = 0; i < 50; i++) files.set(`/Users/mira/big/file-${i}.txt`, 1000)

    const vfs = makeVirtualFs({ directories, files })

    return Effect.gen(function* () {
      const service = yield* Files.Service
      vfs.reset()
      const listed = yield* service.listDirectories("/Users/mira/big")

      assert.strictEqual(listed.data.length, 300)
      assert.strictEqual(listed.data.filter((entry) => entry.repository).length, 150)
      assert.strictEqual(vfs.counts.readDirectoryEntries, 1)
      assert.strictEqual(vfs.counts.stat, 0)
      assert.strictEqual(vfs.counts.exists, 300)
      assert.strictEqual(vfs.counts.realPath, 0)
    }).pipe(Effect.provide(directoryService(vfs.layer)))
  })
})
