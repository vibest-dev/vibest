import { Issue } from "@vibest/schema/issue"
import { NoSuchProject } from "@vibest/schema/project"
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

const ISSUE_REF = {
  name: "issue",
  help: "An issue: its number (1 or I-1) in this project, its id (iss_…), or a unique prefix of the id",
}

const ARTIFACT_HELP = "artifacts/<path> in the project folder, or an http(s) URL. Repeat for each"

const endpoints = HttpApiGroup.make("server.issue").add(
  HttpApiEndpoint.post("issue.create", "/api/issue", {
    payload: Issue.CreateInput,
    success: Issue.Info,
    error: [Forbidden, NotInRepository, NoSuchProject, Issue.InvalidIssue],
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
  HttpApiEndpoint.patch("issue.update", "/api/issue/:ref", {
    params: refParam,
    payload: Issue.UpdateInput,
    success: Issue.Info,
    error: [Forbidden, NotInRepository, NoSuchProject, Issue.NoSuchIssue, Issue.AmbiguousIssue, Issue.InvalidIssue],
  }).pipe(
    described("Update an issue", "agent", {
      cli: {
        command: "issue update",
        output: "object",
        about: "Change an issue's title, status, sessions or artifacts. An issue changes only when told",
        args: ["ref"],
        fields: {
          ref: { ...ISSUE_REF, nonEmpty: false },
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
    query: { status: Schema.optional(Issue.Status), directory: Schema.optional(Schema.String) },
    success: Schema.Array(Issue.Info),
    error: [Forbidden, NotInRepository, NoSuchProject],
  }).pipe(
    described("List the project's issues", "agent", {
      cli: {
        command: "issue ls",
        output: "array",
        about: "This project's issues, by number",
        fields: { status: "Only issues with this status" },
        hide: ["directory"],
      },
    }),
  ),
  HttpApiEndpoint.get("issue.get", "/api/issue/:ref", {
    params: refParam,
    query: { directory: Schema.optional(Schema.String) },
    success: IssueDetail,
    error: [Forbidden, NotInRepository, NoSuchProject, Issue.NoSuchIssue, Issue.AmbiguousIssue, Issue.InvalidIssue],
  }).pipe(
    described("Get one issue and its sessions", "agent", {
      cli: {
        command: "issue get",
        output: "sessions",
        about: "One issue, with its sessions listed as vibest ls --issue lists them",
        args: ["ref"],
        fields: { ref: { ...ISSUE_REF, nonEmpty: false } },
        hide: ["directory"],
      },
    }),
  ),
)

export type IssueEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const IssueGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "issue" }))
