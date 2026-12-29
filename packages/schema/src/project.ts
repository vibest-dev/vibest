import { Schema } from "effect"

import { Environment, EnvironmentIncompatible, EnvironmentUnavailable, EnvironmentNotFound } from "./environment.ts"
import { GuidedError } from "./error.ts"
import { ephemeral } from "./event.ts"
import { ProjectId } from "./id.ts"
import { LocalPath } from "./local-path.ts"
import { ProjectFolder } from "./project-folder.ts"
import { Id as AcceptedProjectId } from "./project-id.ts"
import { Id as SessionId } from "./session-id.ts"
import { SessionNotFound } from "./session.ts"

export * as Project from "./project.ts"

export const Id = AcceptedProjectId

export type Id = typeof Id.Type

export const ProjectKind = Schema.Literals([ProjectFolder.memory, ProjectFolder.artifacts])

export type ProjectKind = typeof ProjectKind.Type

export const Repository = Schema.Struct({
  path: Schema.String,
  identity: Schema.NullOr(Schema.String),
}).annotate({ identifier: "ProjectRepository" })

export type Repository = typeof Repository.Type

export const Info = Schema.Struct({
  projectId: ProjectId,
  directory: Schema.String,
  archivedAt: Schema.NullOr(Schema.Number),
  repositories: Schema.Array(Repository),
  environmentId: Schema.optional(Environment.Id),
}).annotate({ identifier: "ProjectInfo" })

export type Info = typeof Info.Type

export const Suggestion = Schema.Struct({
  directory: Schema.String,
}).annotate({ identifier: "ProjectSuggestion" })

export type Suggestion = typeof Suggestion.Type

export const Event = {
  Updated: ephemeral({ type: "project.updated", schema: { project: Info } }),
  Removed: ephemeral({ type: "project.removed", schema: { projectId: ProjectId } }),
}

export const Folder = Schema.Struct({
  directory: Schema.String,
  preferences: Schema.String,
  notes: Schema.String,
  memory: Schema.String,
  artifacts: Schema.String,
}).annotate({ identifier: "ProjectFolder" })

export type Folder = typeof Folder.Type

export const AddInput = Schema.Struct({ directory: LocalPath }).annotate({ identifier: "ProjectAddInput" })

export type AddInput = typeof AddInput.Type

export const ProjectSearchInput = Schema.Struct({ query: Schema.String, kind: Schema.optional(ProjectKind) })

export const SearchHit = Schema.String.annotate({ description: "A matching line: <kind>/<file>:<line>: <text>" })

export class ProjectCloneFailed extends GuidedError<ProjectCloneFailed>()(
  "ProjectCloneFailed",
  {
    message: Schema.String,
  },
  500,
  () => ({ action: "" }),
) {}

export const CloneFailed = Schema.Union([
  ProjectCloneFailed,
  SessionNotFound,
  EnvironmentNotFound,
  EnvironmentUnavailable,
  EnvironmentIncompatible,
])

export const CloneInput = Schema.Struct({
  url: Schema.String,
  directory: Schema.optional(LocalPath).annotate({
    description:
      "Absolute path of the folder to clone into. Defaults to ~/code/<repository name> in the environment that clones.",
  }),
}).annotate({ identifier: "ProjectCloneInput" })

export const Cloned = Schema.Struct({ projectId: Schema.String, directory: Schema.String })

export const CloneStep = Schema.Union([Schema.Struct({ progress: Schema.String }), Cloned])

export const CreateInput = Schema.Struct({ directory: LocalPath, repositories: Schema.Array(LocalPath) }).annotate({
  identifier: "ProjectCreateInput",
})

export const Created = Schema.Struct({
  directory: Schema.String,
  folders: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      source: Schema.String,
      path: Schema.String,
      branch: Schema.String,
      url: Schema.optional(Schema.String),
      uncommitted: Schema.Array(Schema.String),
    }),
  ),
}).annotate({ identifier: "ProjectCreated" })

export type Created = typeof Created.Type

export const MoveInput = Schema.Struct({ from: LocalPath, to: LocalPath }).annotate({ identifier: "ProjectMoveInput" })

export const Moved = Schema.Struct({
  projectId: ProjectId,
  from: Schema.String,
  to: Schema.String,
  repaired: Schema.Array(Schema.String),
  manual: Schema.Array(Schema.String),
}).annotate({ identifier: "ProjectMoved" })

export type Moved = typeof Moved.Type

export const ArchiveInput = Schema.Struct({ force: Schema.optional(Schema.Boolean) }).annotate({
  identifier: "ProjectArchiveInput",
})

export const Archived = Schema.Struct({
  projectId: ProjectId,
  archivedSessionIds: Schema.Array(SessionId),
  keptWorktrees: Schema.Array(
    Schema.Struct({ sessionId: SessionId, path: Schema.String, reasons: Schema.Array(Schema.String) }),
  ),
  pausedAutomationIds: Schema.Array(Schema.String),
}).annotate({ identifier: "ProjectArchived" })

export type Archived = typeof Archived.Type

export class ProjectCreateFailed extends GuidedError<ProjectCreateFailed>()(
  "ProjectCreateFailed",
  {
    message: Schema.String,
  },
  500,
  () => ({ action: "" }),
) {}

export const ProjectArchiveReason = Schema.Union([
  Schema.Struct({
    type: Schema.tag("live_sessions"),
    sessionIds: Schema.Array(SessionId),
  }),
  Schema.Struct({
    type: Schema.tag("session_archive_failed"),
    sessionId: SessionId,
  }),
]).pipe(Schema.toTaggedUnion("type"), Schema.annotate({ identifier: "ProjectArchiveReason" }))

export type ProjectArchiveReason = typeof ProjectArchiveReason.Type

export class ProjectArchiveRefused extends GuidedError<ProjectArchiveRefused>()(
  "ProjectArchiveRefused",
  {
    message: Schema.String,
    reason: Schema.optionalKey(ProjectArchiveReason),
  },
  409,
  (e) => ({
    action:
      e.reason?.type === "session_archive_failed"
        ? `Archive ${e.reason.sessionId} alone (\`vibest archive ${e.reason.sessionId}\`) to see why it failed, then archive the project again; the project was not archived.`
        : "Stop or archive the sessions the message lists, then archive the project again; the project was not archived.",
  }),
) {}

export class ProjectFolderRefused extends GuidedError<ProjectFolderRefused>()(
  "ProjectFolderRefused",
  { directory: Schema.String },
  422,
  (e) => ({
    message: `${e.directory} cannot be a project: it holds all your other folders`,
    action: "Go to the folder you want to work in and open that one; nothing was recorded.",
  }),
) {}

export class ProjectNotFound extends GuidedError<
  ProjectNotFound,
  | { readonly projectId: string; readonly directory?: never }
  | { readonly directory: string; readonly projectId?: never }
>()(
  "ProjectNotFound",
  {
    projectId: Schema.optionalKey(Schema.String),
    directory: Schema.optionalKey(Schema.String),
  },
  404,
  (e) =>
    e.directory !== undefined
      ? {
          message: `${e.directory} is a repository no project of this environment holds`,
          action: `Add it (\`vibest project add ${e.directory}\`) or work in a project's folder; reading never adds a project.`,
        }
      : {
          message: `no project ${e.projectId} on this environment`,
          action:
            "Use your session's project or ask the user which project is meant; do not create a project for a stale id.",
        },
) {}
