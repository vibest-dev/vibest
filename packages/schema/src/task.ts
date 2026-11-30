import { Schema } from "effect"

import { PositiveInt } from "./event.ts"
import { ProjectId, SessionId } from "./id.ts"

export * as Task from "./task.ts"

const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

export const ID = Schema.String.check(Schema.isStartingWith("tsk_")).pipe(
  Schema.brand("Task.ID"),
  Schema.annotate({ identifier: "TaskId" }),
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
]).annotate({ identifier: "TaskStatus" })

export type Status = typeof Status.Type

export const CLOSED: ReadonlySet<Status> = new Set(["done", "canceled"])

const ARTIFACTS_FOLDER = "artifacts/"

declare const URL: {
  readonly canParse: (url: string) => boolean
  new (url: string): { readonly protocol: string }
}

const isUrl = (value: string) => URL.canParse(value) && ["http:", "https:"].includes(new URL(value).protocol)

const unsafeCharacter = (c: string) => c === "\\" || c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f

const isArtifactPath = (value: string) =>
  value.startsWith(ARTIFACTS_FOLDER) &&
  value.length > ARTIFACTS_FOLDER.length &&
  !Array.from(value).some(unsafeCharacter) &&
  !value.split("/").includes("..")

export const isArtifactRef = (value: string) => isArtifactPath(value) || isUrl(value)

export const Info = Schema.Struct({
  id: ID,
  projectId: ProjectId,
  number: PositiveInt,
  title: Schema.NonEmptyString,
  status: Status,
  sessions: Schema.Array(SessionId),
  artifacts: Schema.Array(Schema.NonEmptyString),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}).annotate({ identifier: "TaskInfo" })

export type Info = typeof Info.Type

export const CreateInput = Schema.Struct({
  title: Schema.String,
  status: optional(Status),
  sessions: optional(Schema.Array(Schema.String)),
  artifacts: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "TaskCreateInput" })

export type CreateInput = typeof CreateInput.Type

export const UpdateInput = Schema.Struct({
  title: optional(Schema.String),
  status: optional(Status),
  sessions: optional(Schema.Array(Schema.String)),
  artifacts: optional(Schema.Array(Schema.String)),
  addSessions: optional(Schema.Array(Schema.String)),
  removeSessions: optional(Schema.Array(Schema.String)),
  addArtifacts: optional(Schema.Array(Schema.String)),
  removeArtifacts: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "TaskUpdateInput" })

export type UpdateInput = typeof UpdateInput.Type

export class NoSuchTask extends Schema.TaggedError<NoSuchTask>()(
  "NoSuchTask",
  { ref: Schema.String },
  { httpApiStatus: 404 },
) {
  override get message() {
    return `no task ${this.ref} in this project`
  }
}

export class AmbiguousTask extends Schema.TaggedError<AmbiguousTask>()(
  "AmbiguousTask",
  { prefix: Schema.String, matches: Schema.Array(Schema.String) },
  { httpApiStatus: 409 },
) {
  override get message() {
    return `${this.prefix} matches ${this.matches.join(", ")}; retry with more characters of the task id`
  }
}

export class InvalidTask extends Schema.TaggedError<InvalidTask>()(
  "InvalidTask",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {}
