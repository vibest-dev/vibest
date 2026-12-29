import { assert, describe, it } from "@effect/vitest"
import { fileInfo } from "@vibest/core/fakes/files"
import { ProjectStore } from "@vibest/core/project/store"
import { ProjectSuggestions } from "@vibest/core/project/suggestions"
import { Project } from "@vibest/schema/project"
import { ConfigProvider, Effect, FileSystem, Layer, Path, PlatformError } from "effect"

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
  readonly notDirAsNotFound?: boolean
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

  const hasFileAncestor = (target: string) => {
    let slash = target.lastIndexOf("/")

    while (slash > 0) {
      const ancestor = target.slice(0, slash)

      if (fileEntries.has(ancestor)) return true
      slash = ancestor.lastIndexOf("/")
    }

    return false
  }

  const counts = { readDirectoryEntries: 0, stat: 0, exists: 0, realPath: 0 }
  const readDirs: Array<string> = []

  const reset = () => {
    counts.readDirectoryEntries = 0
    counts.stat = 0
    counts.exists = 0
    counts.realPath = 0
    readDirs.length = 0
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

        if (mtime !== undefined) return Effect.succeed(fileInfo(mtime))

        if (dirs.has(real)) return Effect.succeed({ ...fileInfo(0), type: "Directory" })

        return Effect.fail(systemFailure("NotFound", "stat", target))
      }),
    exists: (target) =>
      Effect.suspend(() => {
        counts.exists += 1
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

  return { layer, counts, readDirs, reset }
}

const addRepo = (directories: Array<string>, files: Map<string, number>, repoDir: string, headLogMtime?: number) => {
  directories.push(repoDir, `${repoDir}/.git`)

  if (headLogMtime !== undefined) {
    directories.push(`${repoDir}/.git/logs`)
    files.set(`${repoDir}/.git/logs/HEAD`, headLogMtime)
  }
}

const suggestionsLayer = (
  fsLayer: Layer.Layer<FileSystem.FileSystem>,
  projectDirectories: ReadonlyArray<string>,
  home = "/Users/mira",
) =>
  ProjectSuggestions.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        fsLayer,
        Path.layer,
        ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: home })),
        Layer.mock(ProjectStore.Service, {
          listProjects: () =>
            Effect.succeed(
              projectDirectories.map((directory, index) => ({
                id: Project.Id.make(`prj_00000000000${index}TestTestTestTe`),
                directory,
                archivedAt: null,
              })),
            ),
        }),
      ),
    ),
  )

describe("ProjectSuggestions", () => {
  it.effect(
    "orders unregistered main repositories by .git/logs/HEAD time, excludes linked worktrees, existing projects and links to them",
    () => {
      const directories = [
        "/",
        "/Users",
        "/Users/mira",
        "/Users/mira/code",
        "/Users/mira/code/letters",
        "/Users/mira/code/kiln-wt",
        "/Volumes",
        "/Volumes/SSD",
      ]

      const files = new Map<string, number>([
        ["/Users/mira/code/notes.txt", 9999],
        ["/Users/mira/code/kiln-wt/.git", 9500],
      ])

      addRepo(directories, files, "/Users/mira/code/atlas", 9000)
      addRepo(directories, files, "/Users/mira/code/kiln", 5000)
      addRepo(directories, files, "/Users/mira/code/birdsong", 8000)
      addRepo(directories, files, "/Users/mira/code/.dotfiles", 3000)
      addRepo(directories, files, "/Users/mira/code/fresh")
      addRepo(directories, files, "/Volumes/SSD/harbor", 6000)

      const links = new Map([
        ["/Users/mira/code/linked-repo", "/Volumes/SSD/harbor"],
        ["/Users/mira/code/atlas-link", "/Users/mira/code/atlas"],
      ])

      const vfs = makeVirtualFs({ directories, files, links })
      const vfsNotFoundFallback = makeVirtualFs({ directories, files, links, notDirAsNotFound: true })

      return Effect.gen(function* () {
        for (const candidate of [vfs, vfsNotFoundFallback]) {
          const listed = yield* Effect.flatMap(ProjectSuggestions.Service, (service) => service.list()).pipe(
            Effect.provide(suggestionsLayer(candidate.layer, ["/Users/mira/code/atlas"])),
          )

          assert.deepStrictEqual(
            listed.map((item) => item.directory),
            [
              "/Users/mira/code/birdsong",
              "/Users/mira/code/linked-repo",
              "/Users/mira/code/kiln",
              "/Users/mira/code/.dotfiles",
              "/Users/mira/code/fresh",
            ],
          )
        }
      })
    },
  )

  it.effect(
    "reads sibling folders of a project's parent, skips unreadable ones and existing multi-repo projects, and handles direct repos without recursing",
    () => {
      const directories = [
        "/",
        "/Users",
        "/Users/mira",
        "/Users/mira/code",
        "/Users/mira/code/clients",
        "/Users/mira/code/clients/acme",
        "/Users/mira/code/clients/beta",
        "/Users/mira/code/clients/beta/web-wt",
        "/Users/mira/code/clients/beta/nested",
        "/Users/mira/code/clients/multi",
        "/Users/mira/code/clients/solo-wt",
        "/Users/mira/code/clients/locked",
      ]

      const files = new Map<string, number>([
        ["/Users/mira/code/clients/beta/web-wt/.git", 9999],
        ["/Users/mira/code/clients/solo-wt/.git", 9999],
      ])

      addRepo(directories, files, "/Users/mira/code/clients/acme/portal", 7000)
      addRepo(directories, files, "/Users/mira/code/clients/acme/billing", 2000)
      addRepo(directories, files, "/Users/mira/code/clients/beta/web", 5000)
      addRepo(directories, files, "/Users/mira/code/clients/beta/nested/deep", 9000)
      addRepo(directories, files, "/Users/mira/code/clients/multi/api", 8500)
      addRepo(directories, files, "/Users/mira/code/clients/solo", 4000)
      directories.push("/Users/mira/code/clients/solo/src")

      const vfs = makeVirtualFs({
        directories,
        files,
        unreadable: new Set(["/Users/mira/code/clients/locked"]),
      })

      return Effect.gen(function* () {
        const service = yield* ProjectSuggestions.Service
        vfs.reset()
        const listed = yield* service.list()

        assert.deepStrictEqual(
          listed.map((item) => item.directory),
          [
            "/Users/mira/code/clients/beta/web",
            "/Users/mira/code/clients/solo",
            "/Users/mira/code/clients/acme/billing",
          ],
        )
        assert.notInclude(vfs.readDirs, "/Users/mira/code/clients/beta/nested")
        assert.notInclude(vfs.readDirs, "/Users/mira/code/clients/multi")
        assert.notInclude(vfs.readDirs, "/Users/mira/code/clients/solo/src")
      }).pipe(
        Effect.provide(
          suggestionsLayer(vfs.layer, ["/Users/mira/code/clients/acme/portal", "/Users/mira/code/clients/multi"]),
        ),
      )
    },
  )

  it.effect(
    "does not read sibling folders of a project's parent when the folder above is home, contains home, or is the top of a disk",
    () => {
      const directories = [
        "/",
        "/opt",
        "/srv",
        "/Users",
        "/Users/other",
        "/Users/mira",
        "/Users/mira/books",
        "/Users/mira/code",
        "/Users/mira/Documents",
      ]

      const files = new Map<string, number>()

      addRepo(directories, files, "/Users/mira/code/atlas", 5000)
      addRepo(directories, files, "/Users/mira/books/almanac", 9000)
      addRepo(directories, files, "/Users/mira/my-repo", 5000)
      addRepo(directories, files, "/Users/other/secret-repo", 9000)
      addRepo(directories, files, "/opt/my-repo", 5000)
      addRepo(directories, files, "/srv/other-repo", 9000)

      const cases: ReadonlyArray<{
        readonly label: string
        readonly project: string
        readonly forbiddenReads: ReadonlyArray<string>
      }> = [
        {
          label: "above is home",
          project: "/Users/mira/code/atlas",
          forbiddenReads: ["/Users/mira", "/Users/mira/books", "/Users/mira/Documents"],
        },
        {
          label: "above contains home",
          project: "/Users/mira/my-repo",
          forbiddenReads: ["/Users", "/Users/other"],
        },
        {
          label: "above is top of disk",
          project: "/opt/my-repo",
          forbiddenReads: ["/", "/srv"],
        },
      ]

      return Effect.gen(function* () {
        for (const testCase of cases) {
          const vfs = makeVirtualFs({
            directories,
            files,
            unreadable: new Set(["/Users/mira/Documents"]),
          })

          const listed = yield* Effect.gen(function* () {
            const service = yield* ProjectSuggestions.Service
            vfs.reset()

            return yield* service.list()
          }).pipe(Effect.provide(suggestionsLayer(vfs.layer, [testCase.project])))

          assert.deepStrictEqual(listed, [], testCase.label)

          for (const forbidden of testCase.forbiddenReads) assert.notInclude(vfs.readDirs, forbidden, testCase.label)
        }
      })
    },
  )

  it.effect("returns empty with zero filesystem calls when there are no projects", () => {
    const vfs = makeVirtualFs({ directories: ["/", "/Users", "/Users/mira"] })

    return Effect.gen(function* () {
      const service = yield* ProjectSuggestions.Service
      vfs.reset()
      const listed = yield* service.list()

      assert.deepStrictEqual(listed, [])
      assert.strictEqual(vfs.counts.readDirectoryEntries, 0)
      assert.strictEqual(vfs.counts.stat, 0)
      assert.strictEqual(vfs.counts.exists, 0)
      assert.strictEqual(vfs.counts.realPath, 0)
    }).pipe(Effect.provide(suggestionsLayer(vfs.layer, [])))
  })

  it.effect("scans 250 owner folders with 300 repositories in 251 directory reads and 299 stat calls", () => {
    const directories = ["/", "/Users", "/Users/mira", "/Users/mira/ghq", "/Users/mira/ghq/github.com"]
    const files = new Map<string, number>()
    let tick = 1000

    for (let owner = 0; owner < 250; owner++) {
      const ownerDir = `/Users/mira/ghq/github.com/owner-${String(owner).padStart(3, "0")}`
      directories.push(ownerDir)
      const repos = owner < 50 ? 2 : 1

      for (let r = 0; r < repos; r++) {
        tick += 10
        addRepo(directories, files, `${ownerDir}/repo-${r}`, tick)
      }
    }

    const vfs = makeVirtualFs({ directories, files })

    return Effect.gen(function* () {
      const service = yield* ProjectSuggestions.Service
      vfs.reset()
      const listed = yield* service.list()

      assert.strictEqual(listed.length, 299)
      assert.strictEqual(listed[0]?.directory, "/Users/mira/ghq/github.com/owner-249/repo-0")
      assert.strictEqual(listed.at(-1)?.directory, "/Users/mira/ghq/github.com/owner-000/repo-1")
      assert.strictEqual(vfs.counts.readDirectoryEntries, 251)
      assert.strictEqual(vfs.counts.stat, 299)
      assert.strictEqual(vfs.counts.exists, 0)
      assert.strictEqual(vfs.counts.realPath, 0)
    }).pipe(Effect.provide(suggestionsLayer(vfs.layer, ["/Users/mira/ghq/github.com/owner-000/repo-0"])))
  })
})
