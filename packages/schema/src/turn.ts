import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { Execution, Id } from "./session.ts"
import { Text } from "./text.ts"
import { Vcs } from "./vcs.ts"

export * as Turn from "./turn.ts"

export const Changes = Schema.Struct({
  fileCount: Schema.Number,
  additions: Schema.Number,
  deletions: Schema.Number,
}).annotate({ identifier: "TurnChanges" })

export type Changes = typeof Changes.Type

export const Info = Schema.Struct({
  ...Execution.fields,
  allocatedAt: Schema.Number,
  failure: Schema.NullOr(Schema.String).annotateKey({ description: "Why the turn failed, as the harness said it" }),
  changes: Schema.NullOr(Changes).annotateKey({
    description:
      "What the turn changed in the session's folder; null while it runs and when no files were saved for it",
  }),
}).annotate({ identifier: "TurnInfo" })

export type Info = typeof Info.Type

export const RestoreInput = Schema.Struct({
  executionId: Schema.optional(Schema.Number),
  yes: Schema.optional(Schema.Boolean).annotateKey({
    description: "Change the files. Without it no file is changed, and the answer lists those that would be",
  }),
}).annotate({ identifier: "TurnRestoreInput" })

export const RestoreFile = Schema.Struct({
  file: Schema.String,
  status: Vcs.ChangeStatus.annotateKey({
    description: "What going back does: added and modified write the file, deleted removes it",
  }),
  outside: Schema.Boolean.annotateKey({ description: "Whether it was changed outside the session's turns" }),
}).annotate({ identifier: "TurnRestoreFile" })

export type RestoreFile = typeof RestoreFile.Type

export const Restore = Schema.Struct({
  sessionId: Id,
  executionId: Schema.NullOr(Schema.Number),
  files: Schema.Array(RestoreFile).annotateKey({
    description: "With yes the files that were written or removed, without it those that would be",
  }),
  older: Schema.Array(Schema.String).annotateKey({
    description:
      "Files as only the state from before an earlier going back holds them. The command in undo does not return to that state; Git keeps it as the ref undone-<tree> of the last turn",
  }),
  undo: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The command that returns the files to what they were before going back; null when no file was changed and when this returned to them",
  }),
}).annotate({ identifier: "TurnRestore" })

export type Restore = typeof Restore.Type

export class TurnNotFound extends GuidedError<TurnNotFound>()(
  "TurnNotFound",
  { sessionId: Schema.String, executionId: Schema.Number },
  404,
  (e) => ({
    message: `${e.sessionId} has no turn ${e.executionId}`,
    action: `List its turns (\`vibest turn ls ${e.sessionId}\`).`,
    actionBy: "user",
  }),
) {}

export class TurnUnavailable extends GuidedError<TurnUnavailable>()(
  "TurnUnavailable",
  { sessionId: Schema.String, executionId: Schema.NullOr(Schema.Number) },
  409,
  (e) => ({
    message:
      e.executionId === null
        ? `no files are saved from before ${e.sessionId} went back`
        : `no files are saved for turn ${e.executionId} of ${e.sessionId}`,
    action: `Choose a turn that has changes in \`vibest turn ls ${e.sessionId}\`. Files are saved only when the session's folder is the top of a Git repository, and only until the session is archived.`,
    actionBy: "user",
  }),
) {}

const SHOWN = 20

const listed = (items: ReadonlyArray<string>) => {
  const { shown, more } = Text.cap(items, SHOWN)

  return [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join("\n")
}

const sinceOf = (executionId: number | null) => (executionId === null ? "it went back" : `turn ${executionId} began`)

export class TurnRestoreRefused extends GuidedError<TurnRestoreRefused>()(
  "TurnRestoreRefused",
  {
    sessionId: Schema.String,
    executionId: Schema.NullOr(Schema.Number),
    sessionIds: Schema.Array(Schema.String),
  },
  409,
  (e) => ({
    message: `another session worked in the folder of ${e.sessionId} since ${sinceOf(e.executionId)}, and going back would undo its work too:\n\n${listed(e.sessionIds)}`,
    action: "Undo the changes by hand; no file was changed.",
    actionBy: "user",
  }),
) {}
