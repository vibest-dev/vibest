import { Schema } from "effect"

export * as ConfigPlugin from "./plugin.ts"

export const isPath = (target: string) =>
  target.startsWith("/") || target.startsWith("./") || target.startsWith("../") || target.startsWith("file://")

const targetIssue = (target: string): string | undefined => {
  if (target.startsWith("-")) return target.length > 1 ? undefined : '"-" removes nothing'

  if (isPath(target) || target.startsWith("vibest.")) return undefined

  return `${JSON.stringify(target)} is not a path (./, ../, /, file://) or a builtin id (vibest.); npm plugins are not loaded`
}

export const Target = Schema.String.check(Schema.makeFilter(targetIssue))

export const WithOptions = Schema.Struct({
  plugin: Target,
  options: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
})

export const Entry = Schema.Union([Target, WithOptions])

export type Entry = typeof Entry.Type
