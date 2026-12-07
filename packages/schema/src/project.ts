import { Schema } from "effect"

import { MachineIncompatible, MachineUnavailable, UnknownMachine } from "./machine.ts"
import { NoSuchSession } from "./session.ts"

export const ProjectKind = Schema.Literals(["memory", "artifacts"])

export type ProjectKind = typeof ProjectKind.Type

export const ProjectInfoResult = Schema.Struct({
  directory: Schema.String,
  preferences: Schema.String,
  notes: Schema.String,
  memory: Schema.String,
  artifacts: Schema.String,
  problem: Schema.NullOr(Schema.String),
})

export const ProjectSearchInput = Schema.Struct({ query: Schema.String, kind: Schema.optional(ProjectKind) })

export const ProjectActivity = Schema.Literals(["blocked", "done", "working", "idle"])

export type ProjectActivity = typeof ProjectActivity.Type

export class ProjectCloneFailed extends Schema.TaggedError<ProjectCloneFailed>()(
  "ProjectCloneFailed",
  {
    message: Schema.String,
  },
  { httpApiStatus: 500 },
) {}

export const CloneFailed = Schema.Union([
  ProjectCloneFailed,
  NoSuchSession,
  UnknownMachine,
  MachineUnavailable,
  MachineIncompatible,
])

export const CloneRequest = {
  url: Schema.String,
  directory: Schema.optional(Schema.String),
  machine: Schema.optional(Schema.String),
}

export const CloneStep = Schema.Union([
  Schema.Struct({ progress: Schema.String }),
  Schema.Struct({ projectId: Schema.String, directory: Schema.String }),
])

export class ProjectCreateFailed extends Schema.TaggedError<ProjectCreateFailed>()(
  "ProjectCreateFailed",
  {
    message: Schema.String,
  },
  { httpApiStatus: 500 },
) {}

export class ProjectArchiveRefused extends Schema.TaggedError<ProjectArchiveRefused>()(
  "ProjectArchiveRefused",
  {
    message: Schema.String,
  },
  { httpApiStatus: 409 },
) {}

export class NoSuchProject extends Schema.TaggedError<NoSuchProject>()(
  "NoSuchProject",
  {
    project: Schema.String,
  },
  { httpApiStatus: 404 },
) {
  override get message() {
    return `no project ${this.project} on this machine`
  }
}
