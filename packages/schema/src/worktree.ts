import { Schema } from "effect"

import { sessionSlot } from "./id.ts"

export const RepositoryStatus = Schema.Literals(["clean", "dirty", "unsaved", "unknown"])

export type RepositoryStatus = typeof RepositoryStatus.Type

export const WorktreeRepository = Schema.Struct({
  folder: Schema.String,
  branch: Schema.optional(Schema.String),
  commit: Schema.optional(Schema.String),
  status: RepositoryStatus,
  changed: Schema.optional(Schema.Number),
})

export type WorktreeRepository = typeof WorktreeRepository.Type

export const WorktreeSession = Schema.Struct({
  sessionId: sessionSlot(Schema.String),
  title: Schema.String,
  status: Schema.Literals(["live", "archived"]),
})

export type WorktreeSession = typeof WorktreeSession.Type

export const WorktreeInfo = Schema.Struct({
  path: Schema.String,
  repositories: Schema.Array(WorktreeRepository),
  sessions: Schema.Array(WorktreeSession),
})

export type WorktreeInfo = typeof WorktreeInfo.Type

export const WorktreeProject = Schema.Struct({
  projectId: Schema.String,
  directory: Schema.String,
  worktrees: Schema.Array(WorktreeInfo),
})

export type WorktreeProject = typeof WorktreeProject.Type
