import { Effect, Path, Schema } from "effect"

import { ALLOCATION_LEAF } from "../layout.ts"

export * as ConfigWorktree from "./worktree.ts"

export const Info = Schema.Struct({
  directory: Schema.optional(
    Schema.Trim.check(Schema.isNonEmpty()).annotate({
      description: "Parent directory for new worktrees: absolute, ~/..., or relative to the project's checkout",
    }),
  ),
  setup: Schema.optional(
    Schema.Trim.annotate({
      description:
        "Shell command that runs in each new worktree before its agent starts; one in the checkout's .vibest/vibest.json goes before it, and an empty one runs nothing",
    }),
  ),
})

export type Info = typeof Info.Type

export interface Place {
  readonly directory: string | undefined
  readonly worktrees: string
  readonly userHome: string
  readonly project: string | undefined
}

export const isRelative = (path: Path.Path, directory: string) =>
  directory !== "~" && !directory.startsWith("~/") && !path.isAbsolute(directory)

export const parentFor = (path: Path.Path, place: Place) => {
  const { directory } = place

  if (directory === undefined) return place.worktrees

  if (directory === "~") return place.userHome

  if (directory.startsWith("~/")) return path.join(place.userHome, directory.slice(2))

  if (path.isAbsolute(directory)) return path.normalize(directory)

  return place.project === undefined ? place.worktrees : path.resolve(place.project, directory)
}

const segmentsUnder = (path: Path.Path, root: string, directory: string) => {
  const relative = path.relative(root, directory)

  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    return undefined

  return relative.split(path.sep)
}

export const owns = (path: Path.Path, place: Place, directory: string) => {
  if (directory === place.project) return false

  if (segmentsUnder(path, place.worktrees, directory) !== undefined) return true

  const parent = parentFor(path, place)

  if (parent === place.worktrees) return false
  const segments = segmentsUnder(path, parent, directory)

  return segments?.length === 2 && ALLOCATION_LEAF.test(segments[1]!)
}

export const owned = Effect.fnUntraced(function* (
  path: Path.Path,
  real: (directory: string) => Effect.Effect<string>,
  place: Place,
  directory: string,
) {
  if (owns(path, place, directory)) return true

  const parent = parentFor(path, place)

  return owns(
    path,
    {
      ...place,
      worktrees: yield* real(place.worktrees),
      directory: parent === place.worktrees ? undefined : yield* real(parent),
    },
    directory,
  )
})
