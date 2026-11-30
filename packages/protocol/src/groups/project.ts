import { MachineName, ProjectId, SessionId } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
import {
  CloneFailed,
  CloneRequest,
  CloneStep,
  ProjectArchiveRefused,
  ProjectCreateFailed,
  ProjectInfoResult,
  ProjectKind,
} from "@vibest/schema/project"
import { NoSuchProject } from "@vibest/schema/project"
import { MoveRefused, NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import {
  AdmissionMiddleware,
  CallerMiddleware,
  CliOnlyMiddleware,
  ProtocolMiddleware,
  UserOnlyMiddleware,
} from "../middleware.ts"
import { ProjectCreateSuccess } from "../payloads.ts"
import { BooleanFromQuery } from "../schemas.ts"

export const ProjectGroup = HttpApiGroup.make("server.project")
  .add(
    HttpApiEndpoint.post("project.open", "/api/project/open", {
      payload: Schema.Struct({
        directory: Schema.optional(Schema.String),
        machine: Schema.optional(MachineName),
      }),
      success: Schema.Struct({ projectId: ProjectId, directory: Schema.String }),
      error: [Forbidden, NotInRepository, UnknownMachine, MachineUnavailable, MachineIncompatible],
    }).annotateMerge(OpenApi.annotations({ identifier: "project.open", summary: "Open project" })),
  )
  .add(
    HttpApiEndpoint.post("project.create", "/api/project/create", {
      payload: Schema.Struct({ directory: Schema.String, from: Schema.Array(Schema.String) }),
      success: ProjectCreateSuccess,
      error: [Forbidden, ProjectCreateFailed],
    })
      .middleware(UserOnlyMiddleware)
      .middleware(AdmissionMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "project.create", summary: "Create multi-repo project" })),
  )
  .add(
    HttpApiEndpoint.post("project.move", "/api/project/move", {
      payload: Schema.Struct({ from: Schema.String }),
      success: Schema.Struct({
        projectId: ProjectId,
        directory: Schema.String,
        from: Schema.String,
        repaired: Schema.Array(Schema.String),
        manual: Schema.Array(Schema.String),
      }),
      error: [Forbidden, NotInRepository, MoveRefused],
    })
      .middleware(CliOnlyMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "project.move", summary: "Move project" })),
  )
  .add(
    HttpApiEndpoint.post("project.archive", "/api/project/archive", {
      payload: Schema.Struct({
        project: Schema.optional(Schema.String),
        directory: Schema.optional(Schema.String),
        force: Schema.optional(Schema.Boolean),
      }),
      success: Schema.Struct({
        id: ProjectId,
        archivedSessions: Schema.Array(SessionId),
        keptWorktrees: Schema.Array(Schema.String),
        pausedAutomations: Schema.Array(Schema.String),
      }),
      error: [Forbidden, NoSuchProject, ProjectArchiveRefused],
    })
      .middleware(UserOnlyMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "project.archive", summary: "Archive project" })),
  )
  .add(
    HttpApiEndpoint.post("project.unarchive", "/api/project/unarchive", {
      payload: Schema.Struct({ project: Schema.String }),
      success: Schema.Struct({ id: ProjectId, directory: Schema.String }),
      error: [Forbidden, NoSuchProject],
    })
      .middleware(UserOnlyMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "project.unarchive", summary: "Unarchive project" })),
  )
  .add(
    HttpApiEndpoint.get("project.list", "/api/project/list", {
      query: Schema.Struct({ archived: Schema.optional(BooleanFromQuery) }),
      success: Schema.Array(
        Schema.Struct({ id: ProjectId, directory: Schema.String, archivedAt: Schema.NullOr(Schema.Number) }),
      ),
      error: [Forbidden],
    })
      .middleware(UserOnlyMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "project.list", summary: "List projects" })),
  )
  .add(
    HttpApiEndpoint.get("project.info", "/api/project/info", {
      success: ProjectInfoResult,
      error: [Forbidden, NotInRepository],
    }).annotateMerge(OpenApi.annotations({ identifier: "project.info", summary: "Project info" })),
  )
  .add(
    HttpApiEndpoint.get("project.search", "/api/project/search", {
      query: Schema.Struct({
        query: Schema.String,
        kind: Schema.optional(ProjectKind),
      }),
      success: Schema.Array(Schema.String),
      error: [Forbidden, NotInRepository],
    }).annotateMerge(OpenApi.annotations({ identifier: "project.search", summary: "Search project folder" })),
  )
  .add(
    HttpApiEndpoint.post("project.clone", "/api/project/clone", {
      payload: Schema.Struct(CloneRequest),
      success: HttpApiSchema.StreamSse({ data: CloneStep, error: Schema.Union([Forbidden, CloneFailed]) }),
      error: [Forbidden, CloneFailed],
    })
      .middleware(AdmissionMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "project.clone", summary: "Clone project" })),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "project" }))
