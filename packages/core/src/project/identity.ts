import type { Forbidden } from "@vibest/schema/error"
import { ProjectFolderRefused, ProjectNotFound } from "@vibest/schema/project"
import { type NotInRepository, ProjectMoveRefused } from "@vibest/schema/session"
import { Config, Effect, FileSystem, Option, Path, type PlatformError, Result } from "effect"

import { Git } from "../worktree/git.ts"
import { WorktreeLocation } from "../worktree/location.ts"
import { folderToAskGitAbout, inspectProject, inspectSingleCheckout, projectRepositories } from "./create.ts"
import type { ProjectStore } from "./store.ts"

export const holdsEveryFolder = Effect.fn("Project.holdsEveryFolder")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Config.String("HOME").pipe(Config.withDefault(""), Effect.orDie)

  return (
    path.dirname(directory) === directory ||
    directory === (yield* fs.realPath(home).pipe(Effect.orElseSucceed(() => home)))
  )
})

const recordedFolder = Effect.fn("Project.recordedFolder")(function* (
  projectStore: ProjectStore.Interface,
  directory: string,
) {
  const found = yield* projectStore.projectAround(directory)

  if (found === undefined || (found.directory !== directory && (yield* holdsEveryFolder(found.directory))))
    return undefined

  return found.directory
})

export type Located = {
  readonly root: string
  readonly repositories: ReadonlyArray<{ readonly path: string; readonly url: string | undefined }>
  readonly projectRepositories?: ReadonlyArray<{ readonly path: string; readonly url: string | null }> | undefined
}

const locateEveryFolder = (projectStore: ProjectStore.Interface, directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const git = yield* Git.Service

    return yield* inspectProject(directory).pipe(
      Effect.flatMap((located) =>
        Effect.gen(function* () {
          if (located.repositories.some((repository) => repository.path === located.root)) return located

          if (!(yield* holdsEveryFolder(located.root))) return located

          return (yield* projectStore.projectAt(located.root)) === undefined ? undefined : located
        }),
      ),
      Effect.catchTag("NotInRepository", (outside) =>
        Effect.gen(function* () {
          const real = yield* fs.realPath(directory).pipe(Effect.mapError(() => outside))
          const asked = yield* folderToAskGitAbout(real)

          if (asked !== undefined) {
            yield* git.inspect(asked)

            return yield* outside
          }

          const found = yield* recordedFolder(projectStore, real)

          if (found === undefined) return undefined

          if (found === real) return { root: found, repositories: [], projectRepositories: [] } satisfies Located

          return {
            root: found,
            repositories: yield* projectRepositories(found),
            projectRepositories: undefined,
          } satisfies Located
        }),
      ),
    )
  })

const failIfGitLeftover = (directory: string, outside: NotInRepository) =>
  Effect.gen(function* () {
    const git = yield* Git.Service
    const asked = yield* folderToAskGitAbout(directory, false)

    if (asked !== undefined) {
      yield* git.inspect(asked)

      return yield* outside
    }
  })

export const locateProject = Effect.fn("Project.locateProject")(function* (
  projectStore: ProjectStore.Interface,
  directory: string,
  known: (directory: string) => Effect.Effect<boolean> = () => Effect.succeed(false),
) {
  const fs = yield* FileSystem.FileSystem

  return yield* inspectSingleCheckout(directory).pipe(
    Effect.catchTag("NotInRepository", (outside) =>
      Effect.gen(function* () {
        const real = yield* fs.realPath(directory).pipe(Effect.mapError(() => outside))

        if (yield* holdsEveryFolder(real)) {
          if ((yield* projectStore.projectAt(real)) === undefined) return undefined
          yield* failIfGitLeftover(real, outside)

          return { root: real, repositories: [], projectRepositories: [] } satisfies Located
        }

        if ((yield* recordedFolder(projectStore, real)) !== undefined || (yield* known(real)))
          return yield* locateEveryFolder(projectStore, directory)

        yield* failIfGitLeftover(real, outside)

        return undefined
      }),
    ),
  )
})

const orFolder = (
  directory: string,
  find: Effect.Effect<
    Located | undefined,
    NotInRepository | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | Git.Service
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const located = yield* Effect.result(find)

    if (Result.isSuccess(located) && located.success !== undefined) return located.success
    const root = yield* fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory))

    if (yield* holdsEveryFolder(root)) return yield* new ProjectFolderRefused({ directory: root })

    if (Result.isFailure(located)) return yield* located.failure

    return { root, repositories: [], projectRepositories: [] } satisfies Located
  })

export const locateOrFolder = Effect.fn("Project.locateOrFolder")(function* (
  projectStore: ProjectStore.Interface,
  directory: string,
) {
  return yield* orFolder(directory, locateEveryFolder(projectStore, directory))
})

export const locateKnownOrFolder = Effect.fn("Project.locateKnownOrFolder")(function* (
  projectStore: ProjectStore.Interface,
  directory: string,
  known?: (directory: string) => Effect.Effect<boolean>,
) {
  return yield* orFolder(directory, locateProject(projectStore, directory, known))
})

export const folderToWorkIn = Effect.fn("Project.folderToWorkIn")(function* (
  projectDirectory: string,
  standingIn: string,
) {
  const git = yield* Git.Service
  const fs = yield* FileSystem.FileSystem
  const location = yield* WorktreeLocation.Service
  const checkout = yield* git.inspect(standingIn).pipe(Effect.option)

  if (Option.isNone(checkout) || checkout.value.isMainCheckout) return projectDirectory

  if ((yield* fs.realPath(checkout.value.mainCheckout)) !== projectDirectory) return projectDirectory
  const worktree = yield* git.topLevel(standingIn)

  return (yield* location.managed(worktree, projectDirectory)) ? projectDirectory : worktree
}, Effect.orDie)

const repairWorktrees = Effect.fn("Project.repairWorktrees")(function* (
  projectDirectory: string,
  repositories: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const location = yield* WorktreeLocation.Service
  const repaired: Array<string> = []
  const manual: Array<string> = []

  for (const repository of repositories) {
    const admin = path.join(repository, ".git", "worktrees")
    const names = yield* fs.readDirectory(admin).pipe(Effect.orElseSucceed((): Array<string> => []))

    for (const name of names) {
      const gitFile = (yield* fs
        .readFileString(path.join(admin, name, "gitdir"))
        .pipe(Effect.orElseSucceed(() => ""))).trim()

      if (gitFile === "" || !path.isAbsolute(gitFile)) continue
      const worktree = path.dirname(gitFile)

      if (!(yield* location.managed(worktree, projectDirectory))) {
        manual.push(`git -C ${repository} worktree repair ${worktree}`)
        continue
      }

      const line = `gitdir: ${path.join(admin, name)}\n`
      const now = yield* fs.readFileString(gitFile).pipe(Effect.orElseSucceed(() => undefined))

      if (now === undefined || now === line) continue
      yield* fs.writeFileString(gitFile, line).pipe(Effect.orDie)
      repaired.push(worktree)
    }
  }

  return { repaired, manual }
})

export const resolveProject = Effect.fn("Project.resolveProject")(function* (
  projectStore: ProjectStore.Interface,
  located: Located,
) {
  const found = yield* projectStore.projectAt(located.root)

  if (found !== undefined) {
    yield* projectStore.refreshRepositories(found.id, located.repositories)

    return { id: found.id, directory: found.directory ?? located.root }
  }

  const id = yield* projectStore.createProject(located.root, located.repositories)

  return { id, directory: located.root }
})

export const knownProject = Effect.fn("Project.knownProject")(function* (
  projectStore: ProjectStore.Interface,
  located: Located,
) {
  const found = yield* projectStore.projectAt(located.root)

  if (found === undefined) return yield* new ProjectNotFound({ directory: located.root })

  return { id: found.id, directory: found.directory ?? located.root }
})

const resolveThroughExistingAncestor = Effect.fn("Project.resolveThroughExistingAncestor")(function* (target: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const resolve = (current: string, suffix: string[]): Effect.Effect<string> =>
    fs.realPath(current).pipe(
      Effect.map((real) => path.join(real, ...suffix)),
      Effect.catch(() => {
        const up = path.dirname(current)

        return up === current ? Effect.succeed(target) : resolve(up, [path.basename(current), ...suffix])
      }),
    )

  return yield* resolve(target, [])
})

export const moveProjectHere = Effect.fn("Project.moveProjectHere")(function* (
  projectStore: ProjectStore.Interface,
  located: Located,
  from: string,
  allowed: (projectId: string) => Effect.Effect<void, Forbidden> = () => Effect.void,
) {
  const fs = yield* FileSystem.FileSystem
  const old = yield* resolveThroughExistingAncestor(from)
  const recorded = yield* projectStore.projectAt(old)

  if (recorded === undefined || recorded.directory !== old)
    return yield* new ProjectMoveRefused({ message: `no project is recorded at ${old}` })
  yield* allowed(recorded.id)

  if ((yield* projectStore.projectAt(located.root)) !== undefined)
    return yield* new ProjectMoveRefused({ message: `a project is already recorded at ${located.root}` })

  if (yield* fs.exists(old).pipe(Effect.orElseSucceed(() => false)))
    return yield* new ProjectMoveRefused({ message: `${old} still exists; the project has not moved` })

  const fixed = yield* repairWorktrees(
    located.root,
    located.repositories.map((r) => r.path),
  )

  yield* projectStore.moveProject(recorded.id, located.root, located.repositories)
  yield* projectStore.setArchived(recorded.id, false)

  return { id: recorded.id, directory: located.root, from: old, ...fixed }
})
