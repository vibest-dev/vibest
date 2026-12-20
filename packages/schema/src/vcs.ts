import { Schema } from "effect"

import { Location } from "./location.ts"

export * as Vcs from "./vcs.ts"

export const Info = Schema.Struct({
  location: Location.Info,
  provider: Schema.Literal("git"),
  branch: Schema.Struct({ current: Schema.optional(Schema.String), default: Schema.optional(Schema.String) }),
}).annotate({ identifier: "VcsInfo" })

export type Info = typeof Info.Type

export const Base = Schema.Struct({
  name: Schema.String,
  ref: Schema.String,
  source: Schema.Literals(["reflog", "default"]),
}).annotate({ identifier: "VcsBase" })

export type Base = typeof Base.Type

export const BaseAnswer = Schema.Struct({ location: Location.Info, base: Schema.NullOr(Base) }).annotate({
  identifier: "VcsBaseAnswer",
})

export const ChangeStatus = Schema.Literals(["added", "deleted", "modified"])

export type ChangeStatus = typeof ChangeStatus.Type

export const FileStatus = Schema.Struct({
  file: Schema.String,
  additions: Schema.Number,
  deletions: Schema.Number,
  status: ChangeStatus,
}).annotate({ identifier: "VcsFileStatus" })

export type FileStatus = typeof FileStatus.Type

export const FileDiff = Schema.Struct({
  file: Schema.String,
  patch: Schema.String,
  additions: Schema.Number,
  deletions: Schema.Number,
  status: ChangeStatus,
  more: Schema.optional(Schema.Literal(true)).annotateKey({
    description: "An untracked folder listed as one entry (untracked=folders); list it to see its files",
  }),
}).annotate({ identifier: "VcsFileDiff" })

export type FileDiff = typeof FileDiff.Type

export const Mode = Schema.Literals(["working", "branch", "committed"]).annotate({
  description:
    "working: HEAD to the working copy; branch: the merge-base with the base to the working copy; committed: the merge-base to HEAD",
})

export type Mode = typeof Mode.Type

export const Untracked = Schema.Literals(["files", "folders"]).annotate({
  description: "List untracked files one by one, or each untracked folder as one dir/ entry",
})

export type Untracked = typeof Untracked.Type

export const DiffQuery = Schema.Struct({
  ...Location.Query.fields,
  mode: Mode,
  base: Schema.optional(Schema.String).annotateKey({
    description: "The ref to compare against in branch and committed modes (default: the default branch)",
  }),
  context: Schema.optional(Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))).annotateKey(
    { description: "Unchanged lines around each change (default 3)" },
  ),
  untracked: Schema.optional(Untracked),
})

export interface DiffOptions {
  readonly base?: string | undefined
  readonly context?: number | undefined
  readonly untracked?: Untracked | undefined
}
