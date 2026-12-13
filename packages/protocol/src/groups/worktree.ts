import { EnvironmentIncompatible, EnvironmentUnavailable, EnvironmentNotFound } from "@vibest/schema/environment"
import { ProjectNotFound } from "@vibest/schema/project"
import { WorktreeProject } from "@vibest/schema/worktree"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"

const endpoints = HttpApiGroup.make("server.worktree").add(
  HttpApiEndpoint.get("worktree.list", "/api/worktree", {
    headers: ProjectHeaders,
    success: Page("WorktreePage", WorktreeProject),
    error: [Forbidden, ProjectNotFound, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
  }).pipe(described("List worktrees", "open", { codemode: "offered", project: "open" })),
)

export type WorktreeEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const WorktreeGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "worktree", description: "Git worktrees of the projects' sessions" }))
