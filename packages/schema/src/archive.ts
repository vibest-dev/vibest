import { Schema } from "effect"

import { Id as EnvironmentId } from "./environment-id.ts"
import { Id as SessionId } from "./session-id.ts"

export const ArchivedBranch = Schema.Struct({
  repository: Schema.NonEmptyString,
  branch: Schema.NonEmptyString,
})

export type ArchivedBranch = typeof ArchivedBranch.Type

export const ArchiveOutcome = Schema.Struct({
  sessionId: SessionId,
  environmentId: Schema.optional(EnvironmentId),
  processes: Schema.Literals(["exited", "alive", "unknown"]),
  pane: Schema.Literals(["closed", "kept", "none"]),
  workspace: Schema.Literals(["closed", "kept", "none"]),
  worktree: Schema.Literals(["removed", "kept", "gone"]),
  path: Schema.String,
  branches: Schema.Array(ArchivedBranch),
  reasons: Schema.Array(Schema.String),
})

export type ArchiveOutcome = typeof ArchiveOutcome.Type
