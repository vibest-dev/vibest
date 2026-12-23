import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { Execution, Id } from "./session.ts"
import { Text } from "./text.ts"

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
  yes: Schema.optional(Schema.Boolean),
}).annotate({ identifier: "TurnRestoreInput" })

export const Restored = Schema.Struct({
  sessionId: Id,
  executionId: Schema.NullOr(Schema.Number),
  files: Schema.Array(Schema.String),
  undo: Schema.NullOr(Schema.String).annotateKey({
    description: "The command that returns the files to what they were before going back; null when they are that",
  }),
}).annotate({ identifier: "TurnRestored" })

export type Restored = typeof Restored.Type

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
    reason: Schema.Literals(["shared", "changed"]),
    sessionIds: Schema.Array(Schema.String),
    files: Schema.Array(Schema.String),
  },
  409,
  (e) =>
    e.reason === "shared"
      ? {
          message: `another session worked in the folder of ${e.sessionId} since ${sinceOf(e.executionId)}, and going back would undo its work too:\n\n${listed(e.sessionIds)}`,
          action: "Undo the changes by hand; no file was changed.",
          actionBy: "user",
        }
      : {
          message: `files changed outside the turns of ${e.sessionId} since ${sinceOf(e.executionId)}, and going back would undo those changes:\n\n${listed(e.files)}`,
          action: `Pass --yes to go back all the same (\`vibest turn restore ${e.sessionId}${e.executionId === null ? "" : ` ${e.executionId}`} --yes\`); no file was changed.`,
          actionBy: "user",
        },
) {}
