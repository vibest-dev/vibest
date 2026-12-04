import { Issue } from "@vibest/schema/issue"
import { NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { SessionInfo } from "../schemas.ts"

const refParam = { ref: Schema.String }

export const IssueDetail = Schema.Struct({ ...Issue.Info.fields, sessions: Schema.Array(SessionInfo) }).annotate({
  identifier: "IssueDetail",
})

export const IssueGroup = HttpApiGroup.make("server.issue")
  .add(
    HttpApiEndpoint.post("issue.create", "/api/issue", {
      payload: Issue.CreateInput,
      success: Issue.Info,
      error: [Forbidden, NotInRepository, Issue.InvalidIssue],
    }).pipe(described("Create an issue in the project")),
  )
  .add(
    HttpApiEndpoint.patch("issue.update", "/api/issue/:ref", {
      params: refParam,
      payload: Issue.UpdateInput,
      success: Issue.Info,
      error: [Forbidden, NotInRepository, Issue.NoSuchIssue, Issue.AmbiguousIssue, Issue.InvalidIssue],
    }).pipe(described("Update an issue")),
  )
  .add(
    HttpApiEndpoint.get("issue.list", "/api/issue", {
      query: { status: Schema.optional(Issue.Status) },
      success: Schema.Array(Issue.Info),
      error: [Forbidden, NotInRepository],
    }).pipe(described("List the project's issues")),
  )
  .add(
    HttpApiEndpoint.get("issue.get", "/api/issue/:ref", {
      params: refParam,
      success: IssueDetail,
      error: [Forbidden, NotInRepository, Issue.NoSuchIssue, Issue.AmbiguousIssue, Issue.InvalidIssue],
    }).pipe(described("Get one issue and its sessions")),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "issue" }))
