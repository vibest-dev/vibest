import { ProjectCloneFailed } from "@vibest/schema/project"
import { Config, Effect, FileSystem, Path } from "effect"

import { safeRepositoryDirectory } from "../paths.ts"
import { remoteRepositoryName } from "../worktree.ts"

export const DEFAULT_CLONE_DIRECTORY = "~/code"

const refused = (message: string) => new ProjectCloneFailed({ message })

export const cloneDestination = Effect.fn("Project.cloneDestination")(function* (
  url: string,
  directory: string | undefined,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Config.String("HOME").pipe(Config.withDefault(""), Effect.orDie)
  const expand = (p: string) => (p === "~" ? home : p.startsWith("~/") ? path.join(home, p.slice(2)) : p)
  const base = expand(DEFAULT_CLONE_DIRECTORY)

  if (!path.isAbsolute(base))
    return yield* refused(`HOME is not set, so there is no clone base ${DEFAULT_CLONE_DIRECTORY}`)
  const name = remoteRepositoryName(url)

  if (directory === undefined && !safeRepositoryDirectory(name))
    return yield* refused(`${url} names no repository folder; give --dir`)
  const dest = directory === undefined ? path.join(base, name) : path.resolve(base, expand(directory))

  const left = yield* fs.readDirectory(dest).pipe(
    Effect.map((names) => names.length),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(0)),
    Effect.mapError(() => refused(`${dest} exists and is not an empty directory`)),
  )

  if (left > 0) return yield* refused(`${dest} is not empty`)
  yield* fs
    .makeDirectory(path.dirname(dest), { recursive: true })
    .pipe(Effect.mapError((e) => refused(`cannot make ${path.dirname(dest)}: ${e.message}`)))

  return { dest, base }
})
