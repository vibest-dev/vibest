import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { ephemeral, PositiveInt } from "./event.ts"
import { generatedId, ProjectId } from "./id.ts"
import { ProjectFolder } from "./project-folder.ts"
import { WireExact as SessionWireExact } from "./session-id.ts"
import { Info as SessionInfo } from "./session.ts"

export * as Issue from "./issue.ts"

export const ID = Schema.String.check(Schema.isPattern(generatedId("iss"))).pipe(
  Schema.brand("Issue.ID"),
  Schema.annotate({ identifier: "IssueId" }),
)

export type ID = typeof ID.Type

export const Status = Schema.Literals([
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
  "canceled",
]).annotate({ identifier: "IssueStatus" })

export type Status = typeof Status.Type

export const CLOSED: ReadonlySet<Status> = new Set(["done", "canceled"])

export const NUMBER_REF = /^(?:[Ii]-)?([1-9]\d*)$/

export const isNumberRef = (ref: string) => NUMBER_REF.test(ref)

const ARTIFACTS_FOLDER = `${ProjectFolder.artifacts}/`

const URL_REF = /^https?:\/\/\S+$/i

const unsafeCharacter = (c: string) => c === "\\" || c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f

const isUrl = (value: string) => URL_REF.test(value) && !Array.from(value).some(unsafeCharacter)

const isArtifactPath = (value: string) =>
  value.startsWith(ARTIFACTS_FOLDER) &&
  value.length > ARTIFACTS_FOLDER.length &&
  !Array.from(value).some(unsafeCharacter) &&
  !value.split("/").includes("..")

export const isArtifactRef = (value: string) => isArtifactPath(value) || isUrl(value)

export const Info = Schema.Struct({
  issueId: ID,
  projectId: ProjectId,
  number: PositiveInt,
  title: Schema.NonEmptyString,
  status: Status,
  sessions: Schema.Array(SessionWireExact),
  artifacts: Schema.Array(Schema.NonEmptyString),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}).annotate({ identifier: "IssueInfo" })

export type Info = typeof Info.Type

export const Event = {
  Updated: ephemeral({ type: "issue.updated", schema: { issue: Info } }),
}

export const Result = Schema.Struct({ issue: Info, sessions: Schema.Array(SessionInfo) }).annotate({
  identifier: "IssueResult",
})

export type Result = typeof Result.Type

export const CreateInput = Schema.Struct({
  title: Schema.String.annotate({ description: "Its title" }),
  status: Schema.optionalKey(Status),
  sessions: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "A session working on it (ses_… or a unique prefix). Repeat for each",
    }),
  ),
  artifacts: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "An artifact of it: artifacts/<path> in the project folder, or an http(s) URL. Repeat for each",
    }),
  ),
}).annotate({ identifier: "IssueCreateInput" })

export type CreateInput = typeof CreateInput.Type

export const UpdateInput = Schema.Struct({
  title: Schema.optionalKey(Schema.String.annotate({ description: "Its new title" })),
  status: Schema.optionalKey(Status),
  addSessions: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "Link a session to it. Repeat for each",
    }),
  ),
  removeSessions: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "Unlink a session from it. Repeat for each",
    }),
  ),
  addArtifacts: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "Add an artifact: artifacts/<path> in the project folder, or an http(s) URL. Repeat for each",
    }),
  ),
  removeArtifacts: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "Remove an artifact. Repeat for each",
    }),
  ),
}).annotate({ identifier: "IssueUpdateInput" })

export type UpdateInput = typeof UpdateInput.Type

export class IssueNotFound extends GuidedError<IssueNotFound>()(
  "IssueNotFound",
  { issueId: Schema.String },
  404,
  (e) => ({
    message: `no issue ${e.issueId} in this project`,
    action: "Run `vibest issue ls` and use a listed reference.",
  }),
) {}

export class AmbiguousIssue extends GuidedError<AmbiguousIssue>()(
  "AmbiguousIssue",
  { prefix: Schema.String, matches: Schema.Array(Schema.String) },
  409,
  (e) => ({
    message: `${e.prefix} matches ${e.matches.join(", ")}`,
    action: "Retry with more characters of the issue id.",
  }),
) {}

export class InvalidIssue extends GuidedError<InvalidIssue>()("InvalidIssue", { message: Schema.String }, 422, () => ({
  action: "Fix the input as the message says and retry; nothing was recorded.",
})) {}
