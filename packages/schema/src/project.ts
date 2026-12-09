import { Schema } from "effect"

import { MachineIncompatible, MachineUnavailable, MachineNotFound } from "./machine.ts"
import { ProjectFolder } from "./project-folder.ts"
import { SessionNotFound } from "./session.ts"

export const ProjectKind = Schema.Literals([ProjectFolder.memory, ProjectFolder.artifacts])

export type ProjectKind = typeof ProjectKind.Type

export const ProjectInfoResult = Schema.Struct({
  directory: Schema.String,
  preferences: Schema.String,
  notes: Schema.String,
  memory: Schema.String,
  artifacts: Schema.String,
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
  SessionNotFound,
  MachineNotFound,
  MachineUnavailable,
  MachineIncompatible,
])

export const CloneRequest = {
  url: Schema.String,
  directory: Schema.optional(Schema.String),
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

export class ProjectNotFound extends Schema.TaggedError<ProjectNotFound>()(
  "ProjectNotFound",
  {
    project: Schema.String,
  },
  { httpApiStatus: 404 },
) {
  override get message() {
    return `no project ${this.project} on this machine; run vibest in its folder to start one`
  }
}
