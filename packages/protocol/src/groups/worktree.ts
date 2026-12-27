import { EnvironmentIncompatible, EnvironmentUnavailable, EnvironmentNotFound } from "@vibest/schema/environment"
import { ProjectNotFound } from "@vibest/schema/project"
import { WorktreeProject } from "@vibest/schema/worktree"
import { HttpApiEndpoint } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { Page } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"

export const WorktreeGroup = callerGroup(
  "worktree",
  "Git worktrees of the projects' sessions",
  HttpApiEndpoint.get("worktree.list", "/api/worktree", {
    headers: ProjectHeaders,
    success: Page("WorktreePage", WorktreeProject),
    error: [Forbidden, ProjectNotFound, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
  }).pipe(described("List worktrees", "open", { codemode: "offered" })),
)
