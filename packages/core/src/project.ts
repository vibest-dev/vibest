import { Layout } from "@vibest/schema/layout"
import { type Project as ProjectSchema, ProjectKind, ProjectSearchInput } from "@vibest/schema/project"
import { ProjectFolder } from "@vibest/schema/project-folder"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path } from "effect"

import { PlatformNode } from "./effect/platform.ts"
import { childRepositories } from "./project/create.ts"
import { RepositoryUrl, repositoryIdentity } from "./project/repository-url.ts"
import { Git, GIT_CONCURRENCY } from "./worktree/git.ts"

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
  readonly repositoryIdentities: (
    entries: ReadonlyArray<RecordedRepository>,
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

    const identityEntry = (repoPath: string, url: string | null | undefined) =>
      Effect.gen(function* () {
        const identity = url === null || url === undefined ? undefined : yield* identityOf(url)

        return { path: repoPath, identity: identity ?? null } satisfies RepositoryIdentityEntry
      })

    const repositoryIdentities = Effect.fn("Project.repositoryIdentities")(
      (entries: ReadonlyArray<RecordedRepository>) =>
        Effect.forEach(entries, (entry) => identityEntry(entry.path, entry.url), { concurrency: GIT_CONCURRENCY }),
    )

    const liveRepositories = (directory: string) =>
      Effect.gen(function* () {
        const inspected = yield* git.inspect(directory).pipe(Effect.orElseSucceed(() => undefined))

        if (inspected !== undefined) {
          const repoPath = yield* real(inspected.mainCheckout)
          const url = yield* inspected.remoteUrl("project")

          return [yield* identityEntry(repoPath, url)]
        }

        const children = yield* childRepositories(directory).pipe(
          Effect.provideService(Git.Service, git),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.orElseSucceed(() => undefined),
        )

        if (children === undefined || children.length === 0) return undefined

        const byPath = new Map<string, string | undefined>()

        const entries = yield* Effect.forEach(
          children,
          (child) =>
            git.inspect(child.path).pipe(
              Effect.flatMap((info) =>
                Effect.gen(function* () {
                  const repoPath = yield* real(info.mainCheckout)
                  const url = yield* info.remoteUrl("project")

                  return { path: repoPath, url }
                }),
              ),
              Effect.catch(() =>
                Effect.gen(function* () {
                  const repoPath = yield* real(child.path)
                  const url = yield* git.remoteUrl(repoPath, "project")

                  return { path: repoPath, url }
                }),
              ),
            ),
          { concurrency: GIT_CONCURRENCY },
        )

        for (const entry of entries) if (!byPath.has(entry.path)) byPath.set(entry.path, entry.url)

        const sorted = [...byPath.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

        return yield* Effect.forEach(sorted, ([repoPath, url]) => identityEntry(repoPath, url), {
          concurrency: GIT_CONCURRENCY,
        })
      })

    const repositories = Effect.fn("Project.repositories")(function* (
      directory: string | null,
      recorded: ReadonlyArray<RecordedRepository> = [],
    ) {
      const live = directory === null ? undefined : yield* liveRepositories(directory)

      if (live !== undefined) return live

      return yield* Effect.forEach(
        recorded,
        (entry) =>
          Effect.gen(function* () {
            const stored = entry.url === null ? undefined : yield* identityOf(entry.url)

            if (stored !== undefined) return { path: entry.path, identity: stored } satisfies RepositoryIdentityEntry

            const url = yield* git.remoteUrl(entry.path, "project")

            return yield* identityEntry(entry.path, url)
          }),
        { concurrency: GIT_CONCURRENCY },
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
      const hits: string[] = []

      for (const kind of input.kind ? [input.kind] : KINDS) {
        const names = yield* fs
          .readDirectory(dir(scope, kind), { recursive: true })
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))

        for (const name of names.filter((n) => EXTENSIONS.some((e) => n.endsWith(e))).sort()) {
          const content = yield* fs
            .readFileString(path.join(dir(scope, kind), name))
            .pipe(Effect.orElseSucceed(() => ""))

          const rel = name.split(path.sep).join("/")
          content.split("\n").forEach((l, i) => {
            if (hits.length < SEARCH_HITS && l.toLowerCase().includes(q))
              hits.push(`${kind}/${rel}:${i + 1}: ${Text.cut(l.trim(), 200, "")}`)
          })
        }
      }

      return hits
    })

    return Service.of({ folder, search, repositories, repositoryIdentities })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Git.node, RepositoryUrl.node, PlatformNode.fileSystem, PlatformNode.layout, PlatformNode.path],
})
