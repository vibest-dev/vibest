import { Schema } from "effect"
import { HttpApiSchema } from "effect/http-api"

import { GuidedError } from "./guided-error.ts"
import { Location } from "./location.ts"

export * as Files from "./files.ts"

export const EntryType = Schema.Literals(["file", "directory"])

export const Entry = Schema.Struct({
  path: Schema.String,
  type: EntryType,
  size: Schema.Number,
  modifiedAt: Schema.Number,
}).annotate({ identifier: "FileEntry" })

export type Entry = typeof Entry.Type

export const Content = Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array())

export const FIND_LIMIT = 1000

export const FindQuery = Schema.Struct({
  ...Location.Query.fields,
  query: Schema.optional(Schema.String).annotateKey({
    description: "Text the path contains, ignoring case; empty lists every entry",
  }),
  type: Schema.optional(EntryType),
  limit: Schema.optional(
    Schema.FiniteFromString.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(FIND_LIMIT),
    ),
  ).annotateKey({ description: `At most this many entries (default and at most ${FIND_LIMIT})` }),
})

export interface Find {
  readonly query?: string | undefined
  readonly type?: typeof EntryType.Type | undefined
  readonly limit?: number | undefined
}

export class FileNotFound extends GuidedError<FileNotFound>()("FileNotFound", { path: Schema.String }, 404, (e) => ({
  message: `no file ${e.path} in this location`,
  action: "Give the path of a file in the location, relative to it (fs.find lists them); nothing was read.",
})) {}
