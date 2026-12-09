import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { MachineIncompatible, MachineUnavailable, MachineNotFound } from "./machine.ts"
import { SessionNotFound } from "./session.ts"

export const ProjectKind = Schema.Literals(["memory", "artifacts"])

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

export class ProjectCloneFailed extends GuidedError<ProjectCloneFailed>()(
  "ProjectCloneFailed",
  {
    message: Schema.String,
  },
  500,
  () => ({ action: "Fix the cause the message names (address, access or target folder) and clone again." }),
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

export class ProjectCreateFailed extends GuidedError<ProjectCreateFailed>()(
  "ProjectCreateFailed",
  {
    message: Schema.String,
  },
  500,
  () => ({ action: "Fix the cause the message names and create the project again." }),
) {}

export class ProjectArchiveRefused extends GuidedError<ProjectArchiveRefused>()(
  "ProjectArchiveRefused",
  {
    message: Schema.String,
  },
  409,
  () => ({ action: "Resolve what the message names, then archive again; the project was not archived." }),
) {}

export class ProjectNotFound extends GuidedError<ProjectNotFound>()(
  "ProjectNotFound",
  {
    project: Schema.String,
    reason: Schema.optionalKey(Schema.Literals(["unknown", "notAdded"])),
  },
  404,
  (e) =>
    e.reason === "notAdded"
      ? {
          message: `${e.project} is a repository no project of this machine holds`,
          action: `Ask the user to add it (\`vibest project add ${e.project}\`) or work in a project's folder; reading never adds a project.`,
          actionBy: "user",
        }
      : {
          message: `no project ${e.project} on this machine`,
          action: "Run `vibest project ls` and use a listed project id; do not create a project for a stale id.",
        },
) {}
