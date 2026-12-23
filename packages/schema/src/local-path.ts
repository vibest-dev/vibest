import { Schema } from "effect"

export const LocalPath = Schema.String.annotate({ description: "An absolute path" }).check(
  Schema.makeFilter((path) => path.startsWith("/") || `${JSON.stringify(path)} is not an absolute path`),
)
