import { Schema } from "effect"

import { Attention } from "./attention.ts"
import { Event, PositiveInt, Sender } from "./event.ts"
import { SessionId } from "./id.ts"
import { Issue } from "./issue.ts"

export * as ProjectEvent from "./project-event.ts"

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const Repository = Schema.Struct({ path: Text, remote: optional(Text) })
const Repositories = Schema.Array(Repository)

const Base = { projectId: Text }
const options = { durable: { aggregate: "projectId", version: 1 } } as const

export const Created = Event.durable({
  type: "project.created",
  ...options,
  schema: {
    ...Base,
    directory: optional(Text),
    repositories: Repositories,
  },
})

export type Created = Event.Payload<typeof Created>

export const Moved = Event.durable({
  type: "project.moved",
  ...options,
  schema: {
    ...Base,
    from: Text,
    to: Text,
    repositories: Repositories,
  },
})

export type Moved = Event.Payload<typeof Moved>

export const RepositoriesChanged = Event.durable({
  type: "project.repositories_changed",
  ...options,
  schema: {
    ...Base,
    repositories: Repositories,
  },
})

export type RepositoriesChanged = Event.Payload<typeof RepositoriesChanged>

export const Archived = Event.durable({
  type: "project.archived",
  ...options,
  schema: Base,
})

export type Archived = Event.Payload<typeof Archived>

export const Unarchived = Event.durable({
  type: "project.unarchived",
  ...options,
  schema: Base,
})

export type Unarchived = Event.Payload<typeof Unarchived>

export const Public = Event.inventory(Created, Moved, RepositoriesChanged, Archived, Unarchived)

const Sessions = Schema.Array(SessionId)
const Artifacts = Schema.Array(Text)

export const IssueCreated = Event.durable({
  type: "project.issue.created",
  ...options,
  schema: {
    ...Base,
    issueId: Issue.ID,
    number: PositiveInt,
    title: Text,
    status: Issue.Status,
    sessions: Sessions,
    artifacts: Artifacts,
    actor: Sender,
  },
})

export type IssueCreated = Event.Payload<typeof IssueCreated>

export const IssueUpdated = Event.durable({
  type: "project.issue.updated",
  ...options,
  schema: {
    ...Base,
    issueId: Issue.ID,
    title: optional(Text),
    status: optional(Issue.Status),
    sessions: optional(Sessions),
    artifacts: optional(Artifacts),
    actor: Sender,
  },
})

export type IssueUpdated = Event.Payload<typeof IssueUpdated>

export const AttentionOpened = Event.durable({
  type: "project.attention.opened",
  ...options,
  schema: {
    ...Base,
    attentionId: Attention.ID,
    sessionId: optional(SessionId),
    issueId: optional(Issue.ID),
    summary: Text,
    actor: Sender,
  },
})

export type AttentionOpened = Event.Payload<typeof AttentionOpened>

export const AttentionUpdated = Event.durable({
  type: "project.attention.updated",
  ...options,
  schema: {
    ...Base,
    attentionId: Attention.ID,
    issueId: optional(Issue.ID),
    summary: Text,
    actor: Sender,
  },
})

export type AttentionUpdated = Event.Payload<typeof AttentionUpdated>

export const AttentionResolved = Event.durable({
  type: "project.attention.resolved",
  ...options,
  schema: {
    ...Base,
    attentionId: Attention.ID,
    reason: Attention.ResolveReason,
    actor: Sender,
  },
})

export type AttentionResolved = Event.Payload<typeof AttentionResolved>

export const Internal = Event.inventory(
  IssueCreated,
  IssueUpdated,
  AttentionOpened,
  AttentionUpdated,
  AttentionResolved,
)
