import { Issue } from "@vibest/schema/issue"
import { ProjectNotFound } from "@vibest/schema/project"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"

const issueRef = (description: string) => ({
  issueId: Schema.String.annotate({ description }),
})

const ISSUE_ANYWHERE =
  "An issue: its number (1 or I-1) in this project, its id (iss_…), or a unique prefix of the id; outside a project only the id or its prefix"

const ISSUE_IN_PROJECT = "An issue in this project: its number (1 or I-1), its id (iss_…), or a unique prefix of the id"

const ISSUE_REF = { name: "id", help: ISSUE_ANYWHERE }

const SESSION_HELP = `One JSON object per flag, e.g. '{"environmentId":"00000000-0000-4000-8000-000000000001","sessionId":"ses_0123456789abABCDEFGHIJKLMN"}'`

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
            help: "A session working on it. " + SESSION_HELP,
            default: [],
          },
          artifacts: { name: "artifact", help: "An artifact of it: " + ARTIFACT_HELP, default: [] },
        },
      },
    }),
  ),
  HttpApiEndpoint.patch("issue.update", "/api/issue/:issueId", {
    params: issueRef(ISSUE_IN_PROJECT),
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
          issueId: { name: "id", help: ISSUE_IN_PROJECT, nonEmpty: false },
          title: "Its new title",
          status: "Its new status",
          addSessions: { name: "add-session", help: "Link a session to it. " + SESSION_HELP, default: [] },
          removeSessions: { name: "remove-session", help: "Unlink a session from it. " + SESSION_HELP, default: [] },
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
      project: "open",
      cli: {
        command: "issue ls",
        output: "page",
        about: "This project's issues by number, or every project's outside a project, a page at a time",
        fields: { status: "Only issues with this status", ...PAGE_FIELDS },
      },
    }),
  ),
  HttpApiEndpoint.get("issue.get", "/api/issue/:issueId", {
    params: issueRef(ISSUE_ANYWHERE),
    headers: ProjectHeaders,
    success: Issue.Result,
    error: [Forbidden, ProjectNotFound, Issue.IssueNotFound, Issue.AmbiguousIssue, Issue.InvalidIssue],
  }).pipe(
    described("Get one issue and its sessions", "agent", {
      project: "open",
      cli: {
        command: "issue get",
        output: "object",
        about: "One issue and its sessions, including stopped and archived sessions",
        args: ["issueId"],
        fields: { issueId: { ...ISSUE_REF, nonEmpty: false } },
      },
    }),
  ),
)

export type IssueEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const IssueGroup = endpoints
  .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" })
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "issue",
      description: "Project issues: create, list, get, update status, sessions and artifacts",
    }),
  )
