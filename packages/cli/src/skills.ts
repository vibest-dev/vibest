import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Path, Schema } from "effect"

export class UnknownSkill extends Schema.TaggedError<UnknownSkill>()("UnknownSkill", { message: Schema.String }) {}

const PLAIN_NAME = /^[a-z0-9][a-z0-9_-]*$/i

const SOURCE_SKILLS = ["..", "..", "..", "skills"]

export const skillsRoot = Effect.gen(function* () {
  const layout = yield* Layout
  const path = yield* Path.Path
  const embedded = yield* EmbeddedAssets

  return embedded(layout.home)?.skills ?? path.join(import.meta.dirname, ...SOURCE_SKILLS)
})

const skillNames = Effect.fn(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const entries = (yield* fs.readDirectory(root)).sort()

  return yield* Effect.filter(entries, (name) =>
    fs.exists(path.join(root, name, "SKILL.md")).pipe(Effect.orElseSucceed(() => false)),
  )
})

const frontmatterField = (markdown: string, field: string) => {
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(markdown)?.[1] ?? ""
  const line = frontmatter.split("\n").find((line) => line.startsWith(`${field}:`))

  return line?.slice(field.length + 1).trim() ?? ""
}

export const skillDirectory = Effect.fn(function* (name: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* skillsRoot
  const dir = path.join(root, name)

  if (PLAIN_NAME.test(name) && (yield* fs.exists(path.join(dir, "SKILL.md")))) return dir
  const known = (yield* skillNames(root)).join(", ")

  return yield* new UnknownSkill({ message: `no built-in skill ${JSON.stringify(name)}; the skills are ${known}` })
})

export const listSkills = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* skillsRoot

  return yield* Effect.forEach(yield* skillNames(root), (name) =>
    Effect.map(fs.readFileString(path.join(root, name, "SKILL.md")), (markdown) => ({
      name,
      description: frontmatterField(markdown, "description"),
    })),
  )
})

export const readSkill = Effect.fn(function* (name: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  return yield* fs.readFileString(path.join(yield* skillDirectory(name), "SKILL.md"))
})
