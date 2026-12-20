import { Path, Schema } from "effect"

export * as ConfigWorktree from "./worktree.ts"

export const Info = Schema.Struct({
  directory: Schema.Trim.check(Schema.isNonEmpty()).annotate({
    description: "Parent directory for new worktrees: absolute, ~/..., or relative to the project's checkout",
  }),
})

export type Info = typeof Info.Type

export interface Place {
  readonly directory: string | undefined
  readonly worktrees: string
  readonly userHome: string
  readonly project: string
}

export const parentFor = (path: Path.Path, place: Place) => {
  const { directory } = place

  if (directory === undefined) return place.worktrees

  if (directory === "~") return place.userHome

  if (directory.startsWith("~/")) return path.join(place.userHome, directory.slice(2))

  return path.resolve(place.project, directory)
}
