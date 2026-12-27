import { Layout } from "@vibest/schema/layout"
import { type Project as ProjectSchema, ProjectKind, ProjectSearchInput } from "@vibest/schema/project"
import { ProjectFolder } from "@vibest/schema/project-folder"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path } from "effect"

import { PlatformNode } from "./effect/platform.ts"
import { RepositoryUrl, repositoryIdentity } from "./project/repository-url.ts"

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
    recorded: ReadonlyArray<RecordedRepository>,
  ) => Effect.Effect<ReadonlyArray<RepositoryIdentityEntry>>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Project") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const layout = yield* Layout
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const repositoryUrl = yield* RepositoryUrl.Service

    const dir = (scope: ProjectScope, kind: ProjectKind) => path.join(layout.project(scope.id), kind)

    const identityOf = (url: string) =>
      repositoryIdentity(url).pipe(Effect.provideService(RepositoryUrl.Service, repositoryUrl))

    const repositories = Effect.fn("Project.repositories")((recorded: ReadonlyArray<RecordedRepository>) =>
      Effect.forEach(
        recorded,
        (entry) =>
          entry.url === null
            ? Effect.succeed({ path: entry.path, identity: null } satisfies RepositoryIdentityEntry)
            : Effect.map(identityOf(entry.url), (identity): RepositoryIdentityEntry => ({
                path: entry.path,
                identity: identity ?? null,
              })),
        { concurrency: 8 },
      ),
    )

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

    return Service.of({ folder, search, repositories })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [RepositoryUrl.node, PlatformNode.fileSystem, PlatformNode.layout, PlatformNode.path],
})
