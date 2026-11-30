import { Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Path, Schema } from "effect"

import { materializeEmbedded } from "./embedded-assets.ts"

export class UnknownSkill extends Schema.TaggedError<UnknownSkill>()("UnknownSkill", { message: Schema.String }) {}

const PLAIN_NAME = /^[a-z0-9][a-z0-9_-]*$/i

const SOURCE_SKILLS = ["..", "..", "skills"]

export const skillsRoot = Effect.gen(function* () {
  const layout = yield* Layout
  const path = yield* Path.Path

  return materializeEmbedded(layout.home)?.skills ?? path.join(import.meta.dirname, ...SOURCE_SKILLS)
})

const markdownNames = Effect.fn(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem

  if (!(yield* fs.exists(dir))) return []

  return (yield* fs.readDirectory(dir))
    .filter((name) => name.endsWith(".md"))
    .map((name) => name.slice(0, -".md".length))
    .sort()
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
    Effect.gen(function* () {
      const markdown = yield* fs.readFileString(path.join(root, name, "SKILL.md"))

      return {
        name,
        description: frontmatterField(markdown, "description"),
        refs: yield* markdownNames(path.join(root, name, "references")),
      }
    }),
  )
})

export const readSkill = Effect.fn(function* (
  name: string,
  options: { readonly ref?: string; readonly full: boolean },
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* skillDirectory(name)
  const referencesDir = path.join(dir, "references")
  const refs = yield* markdownNames(referencesDir)
  const reference = (ref: string) => fs.readFileString(path.join(referencesDir, `${ref}.md`))

  if (options.ref !== undefined) {
    const ref = options.ref.replace(/\.md$/, "")

    if (refs.includes(ref)) return yield* reference(ref)
    const available = refs.length === 0 ? "it has none" : `it has ${refs.join(", ")}`

    return yield* new UnknownSkill({
      message: `the skill ${name} has no reference ${JSON.stringify(options.ref)}; ${available}`,
    })
  }

  const skill = yield* fs.readFileString(path.join(dir, "SKILL.md"))

  if (!options.full) return skill

  const sections = yield* Effect.forEach(refs, (ref) =>
    Effect.map(reference(ref), (text) => `<!-- references/${ref}.md -->\n\n${text}`),
  )

  return [skill, ...sections].join("\n\n---\n\n")
})
