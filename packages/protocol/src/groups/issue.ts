import { Issue } from "@vibest/schema/issue"
import { NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { cli } from "../cli.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { SessionInfo } from "../schemas.ts"

const refParam = { ref: Schema.String }

const ISSUE_REF = {
  name: "issue",
  help: "An issue: its number (1 or I-1) in this project, its id (iss_…), or a unique prefix of the id",
}

const ARTIFACT_HELP = "artifacts/<path> in the project folder, or an http(s) URL. Repeat for each"

export const IssueDetail = Schema.Struct({ ...Issue.Info.fields, sessions: Schema.Array(SessionInfo) }).annotate({
  identifier: "IssueDetail",
})

export const IssueGroup = HttpApiGroup.make("server.issue")
  .add(
    HttpApiEndpoint.post("issue.create", "/api/issue", {
      payload: Issue.CreateInput,
      success: Issue.Info,
      error: [Forbidden, NotInRepository, Issue.InvalidIssue],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "issue.create",
        summary: "Create an issue in the project",
        override: cli({
          command: "issue create",
          about: "Create an issue in this project; its status is todo unless --status says otherwise",
          args: ["title"],
          fields: {
            status: "backlog, todo, in_progress, in_review, blocked, done or canceled",
            sessions: { name: "session", help: "A session working on it (ses_… or a unique prefix). Repeat for each" },
            artifacts: { name: "artifact", help: ARTIFACT_HELP },
          },
        }),
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("issue.update", "/api/issue/:ref", {
      params: refParam,
      payload: Issue.UpdateInput,
      success: Issue.Info,
      error: [Forbidden, NotInRepository, Issue.NoSuchIssue, Issue.AmbiguousIssue, Issue.InvalidIssue],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "issue.update",
        summary: "Update an issue",
        override: cli({
          command: "issue update",
          about: "Change an issue's title, status, sessions or artifacts. An issue changes only when told",
          args: ["ref"],
          fields: {
            ref: ISSUE_REF,
            title: "Its new title",
            status: "Its new status",
            addSessions: { name: "add-session", help: "Link a session to it. Repeat for each" },
            removeSessions: { name: "remove-session", help: "Unlink a session from it. Repeat for each" },
            addArtifacts: { name: "add-artifact", help: "Add an artifact: " + ARTIFACT_HELP },
            removeArtifacts: { name: "remove-artifact", help: "Remove an artifact. Repeat for each" },
          },
        }),
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("issue.list", "/api/issue", {
      query: { status: Schema.optional(Issue.Status) },
      success: Schema.Array(Issue.Info),
      error: [Forbidden, NotInRepository],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "issue.list",
        summary: "List the project's issues",
        override: cli({
          command: "issue ls",
          about: "This project's issues, by number",
          fields: { status: "Only issues with this status" },
        }),
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("issue.get", "/api/issue/:ref", {
      params: refParam,
      success: IssueDetail,
      error: [Forbidden, NotInRepository, Issue.NoSuchIssue, Issue.AmbiguousIssue, Issue.InvalidIssue],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "issue.get",
        summary: "Get one issue and its sessions",
        override: cli({
          command: "issue get",
          about: "One issue and the sessions on it",
          args: ["ref"],
          fields: { ref: ISSUE_REF },
        }),
      }),
    ),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "issue" }))
