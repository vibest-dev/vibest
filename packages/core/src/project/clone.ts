import { ProjectCloneFailed } from "@vibest/schema/project"
import { Config, Effect, FileSystem, Path } from "effect"

import { safeRepositoryDirectory } from "../paths.ts"
import { remoteRepositoryName } from "../worktree.ts"

const refused = (message: string) => new ProjectCloneFailed({ message })

const defaultDestination = Effect.fn("Project.defaultDestination")(function* (url: string) {
  const path = yield* Path.Path
  const home = yield* Config.String("HOME").pipe(Config.withDefault(""), Effect.orDie)

  if (!path.isAbsolute(home)) return yield* refused("HOME is not set, so there is no clone base ~/code")
  const name = remoteRepositoryName(url)

  if (!safeRepositoryDirectory(name)) return yield* refused(`${url} names no repository folder; give --directory`)

  return path.join(home, "code", name)
})

export const cloneDestination = Effect.fn("Project.cloneDestination")(function* (
  url: string,
  directory: string | undefined,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dest = directory ?? (yield* defaultDestination(url))

  const left = yield* fs.readDirectory(dest).pipe(
    Effect.map((names) => names.length),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(0)),
    Effect.mapError(() => refused(`${dest} exists and is not an empty directory`)),
  )

  if (left > 0) return yield* refused(`${dest} is not empty`)
  yield* fs
    .makeDirectory(path.dirname(dest), { recursive: true })
    .pipe(Effect.mapError((e) => refused(`cannot make ${path.dirname(dest)}: ${e.message}`)))

  return dest
})
