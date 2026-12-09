import { ProjectId, SessionId } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, MachineNotFound } from "@vibest/schema/machine"
import {
  CloneFailed,
  CloneRequest,
  CloneStep,
  ProjectArchiveRefused,
  ProjectCreateFailed,
  ProjectInfoResult,
  ProjectKind,
} from "@vibest/schema/project"
import { ProjectNotFound } from "@vibest/schema/project"
import { MoveRefused, NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageQuery } from "../page.ts"
import { ProjectCreateSuccess } from "../payloads.ts"
import { ProjectHeaders } from "../protocol.ts"
import { BooleanFromQuery } from "../schemas.ts"

const ProjectLocation = Schema.Struct({ projectId: ProjectId, directory: Schema.String })

const endpoints = HttpApiGroup.make("server.project").add(
  HttpApiEndpoint.post("project.open", "/api/project/location", {
    payload: Schema.Struct({
      directory: Schema.String,
    }),
    success: ProjectLocation,
    error: [Forbidden, NotInRepository, MachineNotFound, MachineUnavailable, MachineIncompatible],
  }).pipe(described("Open project", ["user", "remote"])),
  HttpApiEndpoint.get("project.locate", "/api/project/location", {
    query: { directory: Schema.String },
    success: ProjectLocation,
    error: [Forbidden, NotInRepository, ProjectNotFound],
  })
    .middleware(UserMiddleware)
    .pipe(described("Find the project of a folder", "user")),
  HttpApiEndpoint.post("project.create", "/api/project", {
    payload: Schema.Struct({ directory: Schema.String, from: Schema.Array(Schema.String) }),
    success: ProjectCreateSuccess,
    error: [Forbidden, ProjectCreateFailed],
  })
    .middleware(UserMiddleware)
    .middleware(AdmissionMiddleware)
    .pipe(described("Create multi-repo project", "user")),
  HttpApiEndpoint.patch("project.move", "/api/project/location", {
    payload: Schema.Struct({ from: Schema.String, directory: Schema.String }),
    success: Schema.Struct({
      projectId: ProjectId,
      directory: Schema.String,
      from: Schema.String,
      repaired: Schema.Array(Schema.String),
      manual: Schema.Array(Schema.String),
    }),
    error: [Forbidden, NotInRepository, MoveRefused],
  })
    .middleware(UserMiddleware)
    .pipe(described("Move project", "user")),
  HttpApiEndpoint.post("project.archive", "/api/project/:projectId/archive", {
    params: Schema.Struct({ projectId: Schema.String }),
    payload: Schema.Struct({ force: Schema.optional(Schema.Boolean) }),
    success: Schema.Struct({
      id: ProjectId,
      archivedSessions: Schema.Array(SessionId),
      keptWorktrees: Schema.Array(Schema.String),
      pausedAutomations: Schema.Array(Schema.String),
    }),
    error: [Forbidden, ProjectNotFound, ProjectArchiveRefused],
  }).pipe(described("Archive project", ["user", "remote"])),
  HttpApiEndpoint.get("project.list", "/api/project", {
    query: Schema.Struct({ all: Schema.optional(BooleanFromQuery), ...PageQuery }),
    success: Page(
      "ProjectPage",
      Schema.Struct({ id: ProjectId, directory: Schema.String, archivedAt: Schema.NullOr(Schema.Number) }),
    ),
    error: [Forbidden, InvalidCursor],
  })
    .middleware(UserMiddleware)
    .pipe(
      described("List projects", "user", {
        cli: {
          output: "page",
          about:
            "The projects on this machine, a page at a time: {data, cursor}, each with id, directory and archivedAt; pass cursor.next as --cursor for the next page. Only the user runs this",
          fields: { all: { help: "Include archived projects", default: false }, ...PAGE_FIELDS },
        },
      }),
    ),
  HttpApiEndpoint.get("project.info", "/api/project/current", {
    headers: ProjectHeaders,
    success: ProjectInfoResult,
    error: [Forbidden, ProjectNotFound],
  }).pipe(described("Project info", "agent", { codemode: "default" })),
  HttpApiEndpoint.get("project.search", "/api/project/current/search", {
    headers: ProjectHeaders,
    query: Schema.Struct({
      query: Schema.String,
      kind: Schema.optional(ProjectKind),
    }),
    success: Page("ProjectSearchPage", Schema.String),
    error: [Forbidden, ProjectNotFound],
  }).pipe(described("Search project folder", "agent", { codemode: "default" })),
  HttpApiEndpoint.post("project.clone", "/api/project/clone", {
    payload: Schema.Struct(CloneRequest),
    success: HttpApiSchema.StreamSse({ data: CloneStep, error: Schema.Union([Forbidden, CloneFailed]) }),
    error: [Forbidden, CloneFailed],
  })
    .middleware(AdmissionMiddleware)
    .pipe(described("Clone project", ["agent", "remote"])),
)

export type ProjectEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const ProjectGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "project" }))
