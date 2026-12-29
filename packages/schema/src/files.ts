import { Schema } from "effect"
import { HttpApiSchema } from "effect/http-api"

import { GuidedError } from "./guided-error.ts"
import { LocalPath } from "./local-path.ts"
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

export const DirectoryEntry = Schema.Struct({
  name: Schema.String,
  repository: Schema.Boolean,
}).annotate({ identifier: "DirectoryEntry" })

export type DirectoryEntry = typeof DirectoryEntry.Type

export const DirectoryQuery = Schema.Struct({
  directory: Schema.optional(LocalPath),
})

export const Content = Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array())

export const FindQuery = Schema.Struct({
  ...Location.Query.fields,
  query: Schema.optional(Schema.String).annotateKey({
    description: "Text the path contains, ignoring case; empty lists every entry",
  }),
  type: Schema.optional(EntryType),
})

export interface Find {
  readonly query?: string | undefined
  readonly type?: typeof EntryType.Type | undefined
}

export class FileNotFound extends GuidedError<FileNotFound>()("FileNotFound", { path: Schema.String }, 404, (e) => ({
  message: `no file ${e.path} in this location`,
  action: "Give the path of a file in the location, relative to it (fs.find lists them); nothing was read.",
})) {}

export class DirectoryNotFound extends GuidedError<DirectoryNotFound>()(
  "DirectoryNotFound",
  { directory: Schema.String },
  404,
  (e) => ({
    message: `There is no folder ${e.directory}`,
    action: "Give the path of an existing folder; nothing was read.",
  }),
) {}

export class DirectoryUnreadable extends GuidedError<DirectoryUnreadable>()(
  "DirectoryUnreadable",
  { directory: Schema.String },
  403,
  (e) => ({
    message: `Vibest may not read ${e.directory}`,
    action: "Allow Vibest to read this folder in system permissions, or choose another folder; nothing was read.",
    actionBy: "user",
  }),
) {}
