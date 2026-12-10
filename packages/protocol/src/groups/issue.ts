import { Issue } from "@vibest/schema/issue"
import { ProjectNotFound } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"

const refParam = {
  issueId: Schema.String.annotate({
    description:
      "An issue: its number (1 or I-1) in this project, its id (iss_…), or a unique prefix of the id; outside a project only the id or its prefix",
  }),
}

export const IssueDetail = Schema.Struct({ ...Issue.Info.fields, sessions: Schema.Array(Session.Info) }).annotate({
  identifier: "IssueDetail",
})

const ISSUE_REF = {
  name: "id",
  help: "An issue: its number (1 or I-1) in this project, its id (iss_…), or a unique prefix of the id; outside a project only the id or its prefix",
}

const ARTIFACT_HELP = "artifacts/<path> in the project folder, or an http(s) URL. Repeat for each"

const endpoints = HttpApiGroup.make("server.issue").add(
  HttpApiEndpoint.post("issue.create", "/api/issue", {
    headers: ProjectHeaders,
    payload: Issue.CreateInput,
    success: Issue.Info,
    error: [Forbidden, ProjectNotFound, Issue.InvalidIssue],
  }).pipe(
    described("Create an issue in the project", "agent", {
      cli: {
        command: "issue create",
        output: "object",
        about: "Create an issue in this project; its status is todo unless --status says otherwise",
        args: ["title"],
        fields: {
          status: "backlog, todo, in_progress, in_review, blocked, done or canceled",
          sessions: {
            name: "session",
            help: "A session working on it (ses_… or a unique prefix). Repeat for each",
            default: [],
          },
          artifacts: { name: "artifact", help: "An artifact of it: " + ARTIFACT_HELP, default: [] },
        },
      },
    }),
  ),
  HttpApiEndpoint.patch("issue.update", "/api/issue/:issueId", {
    params: refParam,
    headers: ProjectHeaders,
    payload: Issue.UpdateInput,
    success: Issue.Info,
    error: [Forbidden, ProjectNotFound, Issue.IssueNotFound, Issue.AmbiguousIssue, Issue.InvalidIssue],
  }).pipe(
    described("Update an issue", "agent", {
      cli: {
        command: "issue update",
        output: "object",
        about: "Change an issue's title, status, sessions or artifacts. An issue changes only when told",
        args: ["issueId"],
        fields: {
          issueId: { ...ISSUE_REF, nonEmpty: false },
          title: "Its new title",
          status: "Its new status",
          addSessions: { name: "add-session", help: "Link a session to it. Repeat for each", default: [] },
          removeSessions: { name: "remove-session", help: "Unlink a session from it. Repeat for each", default: [] },
          addArtifacts: { name: "add-artifact", help: "Add an artifact: " + ARTIFACT_HELP, default: [] },
          removeArtifacts: { name: "remove-artifact", help: "Remove an artifact. Repeat for each", default: [] },
        },
      },
    }),
  ),
  HttpApiEndpoint.get("issue.list", "/api/issue", {
    headers: ProjectHeaders,
    query: {
      status: Schema.optional(Issue.Status),
      ...PageQuery,
    },
    success: Page("IssuePage", Issue.Info),
    error: [Forbidden, ProjectNotFound, InvalidCursor],
  }).pipe(
    described("List issues", "agent", {
      cli: {
        command: "issue ls",
        output: "page",
        about:
          "This project's issues by number, or every project's outside a project, a page at a time: {data, cursor}; pass cursor.next as --cursor for the next page",
        fields: { status: "Only issues with this status", ...PAGE_FIELDS },
      },
    }),
  ),
  HttpApiEndpoint.get("issue.get", "/api/issue/:issueId", {
    params: refParam,
    headers: ProjectHeaders,
    success: IssueDetail,
    error: [Forbidden, ProjectNotFound, Issue.IssueNotFound, Issue.AmbiguousIssue, Issue.InvalidIssue],
  }).pipe(
    described("Get one issue and its sessions", "agent", {
      cli: {
        command: "issue get",
        output: "object",
        about: "One issue, with its sessions listed as vibest ls --issue lists them",
        args: ["issueId"],
        fields: { issueId: { ...ISSUE_REF, nonEmpty: false } },
      },
    }),
  ),
)

export type IssueEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const IssueGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "issue",
      description: "Project issues: create, list, get, update status, sessions and artifacts",
    }),
  )
