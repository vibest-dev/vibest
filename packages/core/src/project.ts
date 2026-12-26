import { Layout } from "@vibest/schema/layout"
import { type Project as ProjectSchema, ProjectKind, ProjectSearchInput } from "@vibest/schema/project"
import { ProjectFolder } from "@vibest/schema/project-folder"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path } from "effect"

import { PlatformNode } from "./effect/platform.ts"
import { listProjectRepositories } from "./project/create.ts"
import { RepositoryUrl, repositoryIdentity } from "./project/repository-url.ts"
import { Git } from "./worktree/git.ts"

export * as Project from "./project.ts"

export { ProjectStore } from "./project/store.ts"

export { ProjectKind, ProjectSearchInput } from "@vibest/schema/project"

const SEARCH_HITS = 50
const EXTENSIONS = [".md", ".txt", ".json", ".jsonl"]

const KINDS: ReadonlyArray<ProjectKind> = [ProjectFolder.memory, ProjectFolder.artifacts]

export interface ProjectScope {
  readonly id: string
}

export interface RecordedRepository {
  readonly path: string
  readonly url: string | null
}

export interface RepositoryIdentityEntry {
  readonly path: string
  readonly identity: string | null
}

export interface Interface {
  readonly folder: (scope: ProjectScope) => Effect.Effect<ProjectSchema.Folder>
  readonly search: (scope: ProjectScope, input: typeof ProjectSearchInput.Type) => Effect.Effect<ReadonlyArray<string>>
  readonly repositories: (
    directory: string | null,
    recorded?: ReadonlyArray<RecordedRepository>,
  ) => Effect.Effect<ReadonlyArray<RepositoryIdentityEntry>>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Project") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const layout = yield* Layout
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const git = yield* Git.Service
    const repositoryUrl = yield* RepositoryUrl.Service

    const dir = (scope: ProjectScope, kind: ProjectKind) => path.join(layout.project(scope.id), kind)
    const real = (p: string) => fs.realPath(p).pipe(Effect.orElseSucceed(() => p))

    const identityOf = (url: string) =>
      repositoryIdentity(url).pipe(Effect.provideService(RepositoryUrl.Service, repositoryUrl))

    const livePaths = (directory: string) =>
      Effect.gen(function* () {
        const root = yield* git.mainCheckout(directory).pipe(
          Effect.flatMap(real),
          Effect.orElseSucceed(() => undefined),
        )

        if (root !== undefined) return [root]

        const children = yield* listProjectRepositories(directory).pipe(
          Effect.provideService(Git.Service, git),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.orElseSucceed(() => undefined),
        )

        if (children === undefined || children.length === 0) return undefined

        const paths = yield* Effect.forEach(
          children,
          (child) =>
            git.mainCheckout(child.path).pipe(
              Effect.flatMap(real),
              Effect.catch(() => real(child.path)),
            ),
          { concurrency: 8 },
        )

        return [...new Set(paths)].sort()
      })

    const repositories = Effect.fn("Project.repositories")(function* (
      directory: string | null,
      recorded: ReadonlyArray<RecordedRepository> = [],
    ) {
      const paths = directory === null ? undefined : yield* livePaths(directory)

      if (paths !== undefined) {
        return yield* Effect.forEach(
          paths,
          (repoPath) =>
            Effect.gen(function* () {
              const url = yield* git.remoteUrl(repoPath, "project")
              const identity = url === undefined ? undefined : yield* identityOf(url)

              return { path: repoPath, identity: identity ?? null } satisfies RepositoryIdentityEntry
            }),
          { concurrency: 8 },
        )
      }

      return yield* Effect.forEach(
        recorded,
        (entry) =>
          Effect.gen(function* () {
            const stored = entry.url === null ? undefined : yield* identityOf(entry.url)

            if (stored !== undefined) return { path: entry.path, identity: stored } satisfies RepositoryIdentityEntry

            const url = yield* git.remoteUrl(entry.path, "project")
            const identity = url === undefined ? undefined : yield* identityOf(url)

            return { path: entry.path, identity: identity ?? null } satisfies RepositoryIdentityEntry
          }),
        { concurrency: 8 },
      )
    })

    const folder = Effect.fn("Project.folder")((scope: ProjectScope) =>
      Effect.succeed({
        directory: layout.project(scope.id),
        preferences: path.join(layout.project(scope.id), ProjectFolder.preferences),
        notes: path.join(layout.project(scope.id), ProjectFolder.notes),
        memory: dir(scope, ProjectFolder.memory),
        artifacts: dir(scope, ProjectFolder.artifacts),
      }),
    )

    const search = Effect.fn("Project.search")(function* (scope: ProjectScope, input: typeof ProjectSearchInput.Type) {
      const q = input.query.toLowerCase()
      const kinds = input.kind ? [input.kind] : KINDS

      const listings = yield* Effect.forEach(
        kinds,
        (kind) =>
          fs
            .readDirectory(dir(scope, kind), { recursive: true })
            .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])),
        { concurrency: kinds.length },
      )

      const hits: string[] = []

      for (let k = 0; k < kinds.length && hits.length < SEARCH_HITS; k++) {
        const kind = kinds[k]!
        const baseDir = dir(scope, kind)
        const files = listings[k]!.filter((n) => EXTENSIONS.some((e) => n.endsWith(e))).sort()

        for (let offset = 0; offset < files.length && hits.length < SEARCH_HITS; offset += 16) {
          const batch = files.slice(offset, offset + 16)

          const contents = yield* Effect.forEach(
            batch,
            (name) => fs.readFileString(path.join(baseDir, name)).pipe(Effect.orElseSucceed(() => "")),
            { concurrency: 16 },
          )

          for (let i = 0; i < batch.length && hits.length < SEARCH_HITS; i++) {
            const content = contents[i]!

            if (q !== "" && !content.toLowerCase().includes(q)) continue
            const rel = path.sep === "/" ? batch[i]! : batch[i]!.split(path.sep).join("/")
            const lines = content.split("\n")

            for (let lineIdx = 0; lineIdx < lines.length && hits.length < SEARCH_HITS; lineIdx++) {
              const line = lines[lineIdx]!

              if (q === "" || line.toLowerCase().includes(q)) {
                hits.push(`${kind}/${rel}:${lineIdx + 1}: ${Text.cut(line.trim(), 200, "")}`)
              }
            }
          }
        }
      }

      return hits
    })

    return Service.of({ folder, search, repositories })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Git.node, RepositoryUrl.node, PlatformNode.fileSystem, PlatformNode.layout, PlatformNode.path],
})
