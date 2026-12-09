import { Issue } from "@vibest/schema/issue"
import { ProjectNotFound } from "@vibest/schema/project"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"
import { SessionInfo } from "../schemas.ts"

const refParam = {
  issueId: Schema.String.annotate({
    description:
      "An issue: its number (1 or I-1) in this project, its id (iss_…), or a unique prefix of the id; outside a project only the id or its prefix",
  }),
}

export const IssueDetail = Schema.Struct({ ...Issue.Info.fields, sessions: Schema.Array(SessionInfo) }).annotate({
  identifier: "IssueDetail",
})

const endpoints = HttpApiGroup.make("server.issue").add(
  HttpApiEndpoint.post("issue.create", "/api/issue", {
    headers: ProjectHeaders,
    payload: Issue.CreateInput,
    success: Issue.Info,
    error: [Forbidden, ProjectNotFound, Issue.InvalidIssue],
  }).pipe(described("Create an issue in the project", "agent")),
  HttpApiEndpoint.patch("issue.update", "/api/issue/:issueId", {
    params: refParam,
    headers: ProjectHeaders,
    payload: Issue.UpdateInput,
    success: Issue.Info,
    error: [Forbidden, ProjectNotFound, Issue.IssueNotFound, Issue.AmbiguousIssue, Issue.InvalidIssue],
  }).pipe(described("Update an issue", "agent")),
  HttpApiEndpoint.get("issue.list", "/api/issue", {
    headers: ProjectHeaders,
    query: {
      status: Schema.optional(Issue.Status),
      ...PageQuery,
    },
    success: Page("IssuePage", Issue.Info),
    error: [Forbidden, ProjectNotFound, InvalidCursor],
  }).pipe(described("List issues", "agent")),
  HttpApiEndpoint.get("issue.get", "/api/issue/:issueId", {
    params: refParam,
    headers: ProjectHeaders,
    success: IssueDetail,
    error: [Forbidden, ProjectNotFound, Issue.IssueNotFound, Issue.AmbiguousIssue, Issue.InvalidIssue],
  }).pipe(described("Get one issue and its sessions", "agent")),
)

export type IssueEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const IssueGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "issue" }))
