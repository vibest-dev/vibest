import { inside } from "@vibest/schema/layout"
import { ProjectCreateFailed } from "@vibest/schema/project"
import { Effect, Exit, FileSystem, Option, Path, type PlatformError, Result } from "effect"

import { safeRepositoryDirectory, sameWorktreeBucket } from "../paths.ts"
import { Git, type GitState } from "../worktree/git.ts"
import {
  addWorktree,
  copyIncluded,
  gitState,
  mainCheckout,
  removeWorktree,
  repositoryDirectoryName,
} from "../worktree/service.ts"

export interface ProjectFolder {
  readonly name: string
  readonly source: string
  readonly path: string
  readonly branch: string
  readonly url: string | undefined
  readonly uncommitted: ReadonlyArray<string>
}

export interface PinnedFolder {
  readonly name: string
  readonly path: string
  readonly commit: string
}

export interface CreatedProject {
  readonly directory: string
  readonly folders: ReadonlyArray<ProjectFolder>
}

const inspect = (directory: string, given: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const fs = yield* FileSystem.FileSystem
    const refuse = (why: string) => new ProjectCreateFailed({ message: `${given}: ${why}` })
    const info = yield* fs.stat(given).pipe(Effect.mapError(() => refuse("not found")))

    if (info.type !== "Directory") return yield* refuse("not a directory")
    const git = yield* Git.Service
    const top = yield* git.topLevel(given).pipe(Effect.mapError(() => refuse("not a git repository")))
    const source = yield* fs.realPath(top).pipe(Effect.mapError((e) => refuse(e.message)))
    const inside = path.relative(source, directory)

    if (!inside.startsWith("..") && !path.isAbsolute(inside))
      return yield* refuse(`${directory} would be inside this repository`)
    const branch = yield* git.currentBranch(source).pipe(Effect.mapError((e) => refuse(e.message)))

    if (!branch) return yield* refuse("HEAD is detached; switch to a branch first")
    const name = yield* repositoryDirectoryName(source).pipe(Effect.mapError((e) => refuse(e.message)))

    if (!safeRepositoryDirectory(name))
      return yield* refuse(`repository name ${JSON.stringify(name)} cannot be a folder name`)
    const url = yield* git.originUrl(source)
    const uncommitted = yield* git.uncommitted(source).pipe(Effect.mapError((e) => refuse(e.message)))

    return { name, source, path: path.join(directory, name), branch, url, uncommitted } satisfies ProjectFolder
  })

const copy = (folder: ProjectFolder) =>
  Git.Service.use((git) =>
    git.copyRepository({ source: folder.source, dest: folder.path, branch: folder.branch, origin: folder.url }),
  ).pipe(
    Effect.mapError(
      (e) => new ProjectCreateFailed({ message: `copy ${folder.source} -> ${folder.path}: ${e.message}` }),
    ),
  )

export const createProject = Effect.fn("Project.createProject")(function* (
  directory: string,
  sources: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const refuse = (message: string) => new ProjectCreateFailed({ message })

  if (sources.length === 0) return yield* refuse("at least one --from repository is needed")
  const target = path.normalize(directory)

  const existing = yield* fs.stat(target).pipe(
    Effect.map((info) => info.type),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)),
    Effect.mapError((e) => refuse(`${target}: ${e.message}`)),
  )

  if (existing !== undefined && existing !== "Directory")
    return yield* refuse(`${target} exists and is not a directory`)

  if (
    existing === "Directory" &&
    (yield* fs.readDirectory(target).pipe(Effect.mapError((e) => refuse(e.message)))).length > 0
  )
    return yield* refuse(`${target} exists and is not empty`)

  const parent = yield* fs
    .realPath(path.dirname(target))
    .pipe(Effect.mapError(() => refuse(`${path.dirname(target)} does not exist`)))

  const real = path.join(parent, path.basename(target))

  const folders: ProjectFolder[] = []

  for (const source of sources) {
    const folder = yield* inspect(real, source)
    const clash = folders.find((f) => sameWorktreeBucket(f.name, folder.name))

    if (clash)
      return yield* refuse(`${source} and ${clash.source} would both be the folder ${JSON.stringify(folder.name)}`)
    folders.push(folder)
  }

  const made: string[] = []

  const undo = Effect.suspend(() =>
    Effect.forEach(made.toReversed(), (p) => fs.remove(p, { recursive: true }).pipe(Effect.ignore), { discard: true }),
  )

  yield* Effect.gen(function* () {
    if (existing === undefined) {
      yield* fs.makeDirectory(real).pipe(Effect.mapError((e) => refuse(`${real}: ${e.message}`)))
      made.push(real)
    }

    for (const folder of folders) {
      if (existing !== undefined) made.push(folder.path)
      yield* copy(folder)
    }
  }).pipe(Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Effect.uninterruptible(undo))))

  return { directory: real, folders } satisfies CreatedProject
})

export interface ProjectRepository {
  readonly name: string
  readonly path: string
}

const REPO_CONCURRENCY = 8

const ownGitCheckout = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const top = yield* Git.Service.use((git) => git.topLevel(dir)).pipe(Effect.option)

    if (Option.isNone(top)) return false

    return (yield* fs.realPath(top.value)) === (yield* fs.realPath(dir))
  })

export const childRepositories = Effect.fn("Project.childRepositories")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const goneIsUndefined = <A>(read: Effect.Effect<A, PlatformError.PlatformError>) =>
    read.pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))

  const info = yield* goneIsUndefined(fs.stat(directory))

  if (info === undefined || info.type !== "Directory") return undefined
  const names = yield* goneIsUndefined(fs.readDirectory(directory))

  if (names === undefined) return undefined
  const candidates = names.slice().sort().filter(safeRepositoryDirectory)

  const checked = yield* Effect.forEach(
    candidates,
    (name) =>
      Effect.gen(function* () {
        const child = path.join(directory, name)
        const stat = yield* goneIsUndefined(fs.stat(child))

        if (stat === undefined || stat.type !== "Directory" || !(yield* ownGitCheckout(child))) return undefined

        return { name, path: child } satisfies ProjectRepository
      }),
    { concurrency: REPO_CONCURRENCY },
  )

  const found = checked.filter((entry): entry is ProjectRepository => entry !== undefined)

  return found.length > 0 ? found : undefined
})

export const listProjectRepositories = Effect.fn("Project.listProjectRepositories")(function* (directory: string) {
  const git = yield* Git.Service

  return (yield* git.insideWorkTree(directory)) ? undefined : yield* childRepositories(directory)
})

const upwards = (path: Path.Path, directory: string): ReadonlyArray<string> => {
  const parent = path.dirname(directory)

  return parent === directory ? [directory] : [directory, ...upwards(path, parent)]
}

export const outsideGit = Effect.fn("Project.outsideGit")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* Git.Service

  if (yield* git.insideWorkTree(directory)) return false
  const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => undefined))

  if (names === undefined) return false
  const children = names.filter(safeRepositoryDirectory).map((name) => path.join(directory, name))

  const repositories = yield* Effect.filter(
    [...upwards(path, directory), ...children],
    (place) => fs.exists(path.join(place, ".git")).pipe(Effect.orElseSucceed(() => false)),
    { concurrency: REPO_CONCURRENCY },
  )

  return repositories.length === 0
})

const resolveProjectRoot = Effect.fn("Project.resolveProjectRoot")(function* (directory: string) {
  const git = yield* Git.Service
  const single = yield* Effect.result(git.inspect(directory))

  if (Result.isSuccess(single)) return { root: single.success.mainCheckout, inspections: [single.success] }

  const children = yield* childRepositories(directory)

  if (children) {
    const path = yield* Path.Path

    const inspected = yield* Effect.forEach(children, (child) => git.inspect(child.path).pipe(Effect.option), {
      concurrency: REPO_CONCURRENCY,
    })

    if (
      inspected.every(
        (entry): entry is Option.Some<Git.GitInspection> => Option.isSome(entry) && entry.value.isMainCheckout,
      )
    )
      return { root: directory, inspections: inspected.map((entry) => entry.value) }

    const linked = inspected.filter(
      (entry): entry is Option.Some<Git.GitInspection> => Option.isSome(entry) && !entry.value.isMainCheckout,
    )

    if (
      linked.length === children.length &&
      new Set(linked.map((entry) => path.dirname(entry.value.mainCheckout))).size === 1
    ) {
      const linkedParent = path.dirname(linked[0]!.value.mainCheckout)
      const nested = yield* listProjectRepositories(linkedParent)

      const nestedChecks = nested
        ? yield* Effect.forEach(nested, (child) => git.isMainCheckout(child.path), { concurrency: REPO_CONCURRENCY })
        : undefined

      return {
        root: nested && nestedChecks?.every(Boolean) ? linkedParent : yield* git.mainCheckout(linkedParent),
        inspections: undefined,
      }
    }
  }

  return yield* single.failure
})

export const projectRoot = Effect.fn("Project.projectRoot")((directory: string) =>
  Effect.map(resolveProjectRoot(directory), ({ root }) => ({ root })),
)

export interface RepositoryPlace {
  readonly path: string
  readonly url: string | undefined
}

export interface InspectedRepository {
  readonly path: string
  readonly inspection: Git.GitInspection
}

export interface InspectedProject {
  readonly root: string
  readonly repositories: ReadonlyArray<RepositoryPlace>
  readonly projectRepositories: ReadonlyArray<{ readonly path: string; readonly url: string | null }>
}

const dedupeRepositories = <A extends { readonly path: string }>(entries: ReadonlyArray<A>) => {
  const byPath = new Map<string, A>()

  for (const entry of entries) if (!byPath.has(entry.path)) byPath.set(entry.path, entry)

  return [...byPath.values()]
}

const realInspections = (inspections: ReadonlyArray<Git.GitInspection>, concurrency = REPO_CONCURRENCY) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Effect.forEach(
      inspections,
      (inspection) =>
        fs.realPath(inspection.mainCheckout).pipe(
          Effect.orElseSucceed(() => inspection.mainCheckout),
          Effect.map((repoPath): InspectedRepository => ({ path: repoPath, inspection })),
        ),
      { concurrency },
    ),
  ).pipe(Effect.map(dedupeRepositories))

export const inspectLiveRepositories = (directory: string, concurrency = REPO_CONCURRENCY) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const git = yield* Git.Service
    const real = (p: string) => fs.realPath(p).pipe(Effect.orElseSucceed(() => p))

    const inspectOne = (dir: string) =>
      git.inspect(dir).pipe(
        Effect.flatMap((inspection) =>
          Effect.map(real(inspection.mainCheckout), (repoPath): InspectedRepository => ({
            path: repoPath,
            inspection,
          })),
        ),
      )

    const single = yield* inspectOne(directory).pipe(Effect.orElseSucceed(() => undefined))

    if (single !== undefined) return [single]

    const children = yield* childRepositories(directory).pipe(Effect.orElseSucceed(() => undefined))

    if (children === undefined || children.length === 0) return undefined

    const entries = yield* Effect.forEach(
      children,
      (child) =>
        inspectOne(child.path).pipe(
          Effect.catch(() =>
            Effect.map(real(child.path), (repoPath): InspectedRepository => ({
              path: repoPath,
              inspection: {
                mainCheckout: repoPath,
                isMainCheckout: true,
                remoteUrl: (order = "ranked") => git.remoteUrl(repoPath, order),
              },
            })),
          ),
        ),
      { concurrency },
    )

    return dedupeRepositories(entries)
  })

export const inspectProject = Effect.fn("Project.inspectProject")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const resolved = yield* resolveProjectRoot(directory)
  const root = yield* fs.realPath(resolved.root)

  const entries =
    resolved.inspections !== undefined
      ? yield* realInspections(resolved.inspections)
      : ((yield* inspectLiveRepositories(root)) ?? [])

  const places = yield* Effect.forEach(
    entries,
    ({ path: repoPath, inspection }) =>
      Effect.gen(function* () {
        return {
          path: repoPath,
          url: yield* inspection.remoteUrl("ranked"),
          projectUrl: (yield* inspection.remoteUrl("project")) ?? null,
        }
      }),
    { concurrency: REPO_CONCURRENCY },
  )

  return {
    root,
    repositories: places.map(({ path: repoPath, url }): RepositoryPlace => ({ path: repoPath, url })),
    projectRepositories: places
      .map(({ path: repoPath, projectUrl }) => ({ path: repoPath, url: projectUrl }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  } satisfies InspectedProject
})

export const projectRepositories = Effect.fn("Project.projectRepositories")(function* (root: string) {
  return yield* Effect.forEach(
    (yield* inspectLiveRepositories(root)) ?? [],
    ({ path: repoPath, inspection }) =>
      inspection.remoteUrl("ranked").pipe(Effect.map((url): RepositoryPlace => ({ path: repoPath, url }))),
    { concurrency: REPO_CONCURRENCY },
  )
})

const removeWorktrees = (
  worktrees: ReadonlyArray<{ readonly repository: string; readonly worktree: string }>,
  workspace: string,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem

    for (const { repository, worktree } of worktrees.toReversed())
      yield* removeWorktree(repository, worktree).pipe(Effect.ignore)
    const left = yield* fs.readDirectory(workspace).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))

    if (left.length === 0) yield* fs.remove(workspace, { recursive: true }).pipe(Effect.ignore)
  })

export const createIsolatedWorktrees = Effect.fn("Project.createIsolatedWorktrees")(function* (
  folders: ReadonlyArray<Pick<ProjectFolder, "name" | "path"> | PinnedFolder>,
  workspace: string,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(workspace, { recursive: true })
  const made: Array<{ readonly repository: string; readonly worktree: string }> = []
  yield* Effect.gen(function* () {
    for (const folder of folders) {
      const worktree = inside(path, workspace, folder.name)
      made.push({ repository: folder.path, worktree })
      yield* addWorktree(folder.path, worktree, "commit" in folder ? folder.commit : undefined)
      yield* copyIncluded(folder.path, worktree)
    }
  }).pipe(
    Effect.onExit((exit) =>
      Exit.isSuccess(exit) ? Effect.void : Effect.uninterruptible(removeWorktrees(made, workspace)),
    ),
  )

  return made.map((entry) => entry.worktree)
})

export const discardIsolatedWorktrees = Effect.fn("Project.discardIsolatedWorktrees")(function* (workspace: string) {
  const folders = (yield* listProjectRepositories(workspace)) ?? []

  const entries = yield* Effect.forEach(
    folders,
    (folder) =>
      mainCheckout(folder.path).pipe(
        Effect.option,
        Effect.map((checkout) => ({
          repository: Option.getOrElse(checkout, () => folder.path),
          worktree: folder.path,
        })),
      ),
    { concurrency: REPO_CONCURRENCY },
  )

  yield* removeWorktrees(entries, workspace)
})

export interface RepositoryGit extends GitState {
  readonly name: string
}

export const workspaceGit = Effect.fn("Project.workspaceGit")(function* (workspace: string) {
  const folders = yield* listProjectRepositories(workspace)

  if (!folders) return undefined

  return yield* Effect.forEach(
    folders,
    (folder) =>
      gitState(folder.path).pipe(
        Effect.map((state): RepositoryGit => ({
          name: folder.name,
          ...(state ?? {
            branch: "",
            pushed: false,
            saved: false,
            why: "git cannot read it",
          }),
        })),
      ),
    { concurrency: REPO_CONCURRENCY },
  )
})
