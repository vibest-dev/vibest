import { EnvironmentIncompatible, EnvironmentUnavailable, EnvironmentNotFound } from "@vibest/schema/environment"
import { LocalPath } from "@vibest/schema/local-path"
import { CloneFailed, CloneStep, ProjectArchiveRefused, ProjectCreateFailed, Project } from "@vibest/schema/project"
import { ProjectFolderRefused, ProjectNotFound } from "@vibest/schema/project"
import { ProjectMoveRefused, NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiSchema } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"
import { BooleanFromQuery } from "../schemas.ts"

const ProjectPage = Page("ProjectPage", Project.Info)

export { ProjectPage }

export const ProjectGroup = callerGroup(
  "project",
  "Projects: open, locate, create, clone, move, archive, list, suggestions, its folder and search",
  HttpApiEndpoint.post("project.add", "/api/project/location", {
    payload: Project.AddInput,
    success: Project.Info,
    error: [
      Forbidden,
      NotInRepository,
      ProjectFolderRefused,
      EnvironmentNotFound,
      EnvironmentUnavailable,
      EnvironmentIncompatible,
    ],
  }).pipe(described("Open project", "agent")),
  HttpApiEndpoint.get("project.locate", "/api/project/location", {
    query: { directory: LocalPath },
    success: Project.Info,
    error: [Forbidden, NotInRepository, ProjectNotFound],
  }).pipe(described("Find the project of a folder", "agent")),
  HttpApiEndpoint.post("project.create", "/api/project", {
    payload: Project.CreateInput,
    success: Project.Created,
    error: [Forbidden, ProjectCreateFailed],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Create multi-repo project", "agent")),
  HttpApiEndpoint.patch("project.move", "/api/project/location", {
    payload: Project.MoveInput,
    success: Project.Moved,
    error: [Forbidden, NotInRepository, ProjectMoveRefused],
  }).pipe(described("Move project", "agent")),
  HttpApiEndpoint.post("project.archive", "/api/project/:projectId/archive", {
    params: Schema.Struct({ projectId: Schema.String }),
    payload: Project.ArchiveInput,
    success: Project.Archived,
    error: [Forbidden, ProjectNotFound, ProjectArchiveRefused],
  }).pipe(described("Archive project", "agent")),
  HttpApiEndpoint.get("project.list", "/api/project", {
    query: Schema.Struct({ archived: Schema.optional(BooleanFromQuery), ...PageQuery }),
    success: ProjectPage,
    error: [Forbidden, InvalidCursor],
  }).pipe(described("List projects", "agent")),
  HttpApiEndpoint.get("project.suggestion.list", "/api/project/suggestion", {
    success: Page("ProjectSuggestionPage", Project.Suggestion),
    error: [Forbidden, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
  }).pipe(
    described("List Git repositories beside existing projects that are not projects yet", "user", {
      description:
        "Main checkouts (no linked worktrees) beside this environment's projects and their sibling parent folders, ordered by most recent .git/logs/HEAD change first.",
    }),
  ),
  HttpApiEndpoint.get("project.current", "/api/project/current", {
    headers: ProjectHeaders,
    success: Project.Folder,
    error: [Forbidden, ProjectNotFound],
  }).pipe(
    described("The project folder: its directory and its preferences, notes, memory and artifacts paths", "agent", {
      codemode: "default",
    }),
  ),
  HttpApiEndpoint.get("project.search", "/api/project/current/search", {
    headers: ProjectHeaders,
    query: Project.ProjectSearchInput,
    success: Page("ProjectSearchPage", Project.SearchHit),
    error: [Forbidden, ProjectNotFound],
  }).pipe(described("Search the project folder's memory and artifacts for text", "agent", { codemode: "default" })),
  HttpApiEndpoint.post("project.clone", "/api/project/clone", {
    payload: Project.CloneInput,
    success: HttpApiSchema.StreamSse({ data: CloneStep, error: Schema.Union([Forbidden, CloneFailed]) }),
    error: [Forbidden, ...CloneFailed.members],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Clone project", "agent")),
)
