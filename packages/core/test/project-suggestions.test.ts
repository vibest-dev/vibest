import { assert, describe, it } from "@effect/vitest"
import { virtualFs } from "@vibest/core/fakes/files"
import { ProjectStore } from "@vibest/core/project/store"
import { ProjectSuggestions } from "@vibest/core/project/suggestions"
import { Project } from "@vibest/schema/project"
import { ConfigProvider, Effect, type FileSystem, Layer, Path } from "effect"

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
    "orders unregistered main repositories by .git/logs/HEAD time, excludes linked worktrees, hidden dot-folders, existing projects and links to them",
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
      addRepo(directories, files, "/Volumes/SSD/hidden-target", 7000)

      const links = new Map([
        ["/Users/mira/code/linked-repo", "/Volumes/SSD/harbor"],
        ["/Users/mira/code/.linked-dotfiles", "/Volumes/SSD/hidden-target"],
        ["/Users/mira/code/atlas-link", "/Users/mira/code/atlas"],
      ])

      const vfs = virtualFs({ directories, files, links })
      const vfsNotFoundFallback = virtualFs({ directories, files, links, notDirAsNotFound: true })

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
              "/Users/mira/code/fresh",
            ],
          )
        }
      })
    },
  )

  it.effect("leaves out hidden dot-folders like ~/.nvm and hidden sibling parent folders", () => {
    const directories = [
      "/",
      "/Users",
      "/Users/mira",
      "/Users/mira/code",
      "/Users/mira/code/clients",
      "/Users/mira/code/clients/acme",
      "/Users/mira/code/clients/.hidden",
    ]

    const files = new Map<string, number>()

    addRepo(directories, files, "/Users/mira/bookshop", 5000)
    addRepo(directories, files, "/Users/mira/.nvm", 9000)
    addRepo(directories, files, "/Users/mira/garden", 4000)
    addRepo(directories, files, "/Users/mira/code/clients/acme/portal", 7000)
    addRepo(directories, files, "/Users/mira/code/clients/.hidden/secret", 9500)

    const vfs = virtualFs({ directories, files })

    return Effect.gen(function* () {
      const service = yield* ProjectSuggestions.Service
      vfs.reset()
      const listed = yield* service.list()

      assert.deepStrictEqual(
        listed.map((item) => item.directory),
        ["/Users/mira/garden"],
      )
      assert.notInclude(vfs.readDirs, "/Users/mira/.nvm")
      assert.notInclude(vfs.readDirs, "/Users/mira/code/clients/.hidden")
    }).pipe(
      Effect.provide(suggestionsLayer(vfs.layer, ["/Users/mira/bookshop", "/Users/mira/code/clients/acme/portal"])),
    )
  })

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

      const vfs = virtualFs({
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
          const vfs = virtualFs({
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

  it.effect(
    "does not read the top of a mounted disk while still suggesting neighbours in the project's parent, and reads deeper folders on the same disk",
    () => {
      const directories = [
        "/",
        "/Users",
        "/Users/mira",
        "/Volumes",
        "/Volumes/Backup",
        "/Volumes/SSD",
        "/Volumes/SSD/Photos",
        "/Volumes/SSD/code",
        "/Volumes/SSD/code/acme",
        "/Volumes/SSD/code/beta",
      ]

      const files = new Map<string, number>()

      addRepo(directories, files, "/Volumes/SSD/code/atlas", 5000)
      addRepo(directories, files, "/Volumes/SSD/code/kiln", 7000)
      addRepo(directories, files, "/Volumes/SSD/Photos/album", 9000)
      addRepo(directories, files, "/Volumes/SSD/code/acme/portal", 6000)
      addRepo(directories, files, "/Volumes/SSD/code/beta/web", 8000)
      addRepo(directories, files, "/Volumes/SSD/root-repo", 5000)
      addRepo(directories, files, "/Volumes/SSD/harbor", 6500)
      addRepo(directories, files, "/Volumes/Backup/archive", 9500)

      const mounts = new Map([
        ["/Volumes/SSD", 2n],
        ["/Volumes/Backup", 3n],
      ])

      return Effect.gen(function* () {
        const directOnMount = virtualFs({ directories, files, mounts })

        const besideCode = yield* Effect.gen(function* () {
          const service = yield* ProjectSuggestions.Service
          directOnMount.reset()

          return yield* service.list()
        }).pipe(Effect.provide(suggestionsLayer(directOnMount.layer, ["/Volumes/SSD/code/atlas"])))

        assert.deepStrictEqual(
          besideCode.map((item) => item.directory),
          ["/Volumes/SSD/code/kiln"],
        )
        assert.notInclude(directOnMount.readDirs, "/Volumes/SSD")
        assert.notInclude(directOnMount.readDirs, "/Volumes/SSD/Photos")

        const nestedOnMount = virtualFs({ directories, files, mounts })

        const deeper = yield* Effect.gen(function* () {
          const service = yield* ProjectSuggestions.Service
          nestedOnMount.reset()

          return yield* service.list()
        }).pipe(Effect.provide(suggestionsLayer(nestedOnMount.layer, ["/Volumes/SSD/code/acme/portal"])))

        assert.deepStrictEqual(
          deeper.map((item) => item.directory),
          ["/Volumes/SSD/code/beta/web", "/Volumes/SSD/code/kiln", "/Volumes/SSD/code/atlas"],
        )
        assert.include(nestedOnMount.readDirs, "/Volumes/SSD/code")
        assert.notInclude(nestedOnMount.readDirs, "/Volumes/SSD")

        const atMountRoot = virtualFs({ directories, files, mounts })

        const rootSiblings = yield* Effect.gen(function* () {
          const service = yield* ProjectSuggestions.Service
          atMountRoot.reset()

          return yield* service.list()
        }).pipe(Effect.provide(suggestionsLayer(atMountRoot.layer, ["/Volumes/SSD/root-repo"])))

        assert.deepStrictEqual(
          rootSiblings.map((item) => item.directory),
          ["/Volumes/SSD/harbor"],
        )
        assert.notInclude(atMountRoot.readDirs, "/Volumes")
        assert.notInclude(atMountRoot.readDirs, "/Volumes/Backup")
      })
    },
  )

  it.effect("returns empty with zero filesystem calls when there are no projects", () => {
    const vfs = virtualFs({ directories: ["/", "/Users", "/Users/mira"] })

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

  it.effect("scans 250 owner folders with 300 repositories in 251 directory reads and 302 stat calls", () => {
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

    const vfs = virtualFs({ directories, files })

    return Effect.gen(function* () {
      const service = yield* ProjectSuggestions.Service
      vfs.reset()
      const listed = yield* service.list()

      assert.strictEqual(listed.length, 299)
      assert.strictEqual(listed[0]?.directory, "/Users/mira/ghq/github.com/owner-249/repo-0")
      assert.strictEqual(listed.at(-1)?.directory, "/Users/mira/ghq/github.com/owner-000/repo-1")
      assert.strictEqual(vfs.counts.readDirectoryEntries, 251)
      assert.strictEqual(vfs.counts.stat, 302)
      assert.strictEqual(vfs.counts.exists, 0)
      assert.strictEqual(vfs.counts.realPath, 0)
    }).pipe(Effect.provide(suggestionsLayer(vfs.layer, ["/Users/mira/ghq/github.com/owner-000/repo-0"])))
  })
})
