import { Schema } from "effect"

import { Attention } from "./attention.ts"
import { Event, PositiveInt, Actor, HistoricalActor, StoredActor } from "./event.ts"
import { generatedBody } from "./id-form.ts"
import { Issue } from "./issue.ts"
import { Ref, Id as SessionId } from "./session-id.ts"

export * as ProjectEvent from "./project-event.ts"

const Text = Schema.NonEmptyString
const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

const Repository = Schema.Struct({ path: Text, url: optional(Text) })
const Repositories = Schema.Array(Repository)
const StoredRepositories = Schema.Array(Repository.pipe(Schema.encodeKeys({ url: "remote" })))

const Base = { projectId: Text }
const options = { durable: { aggregate: "projectId", version: 1 } } as const
const next = { durable: { aggregate: "projectId", version: 2 } } as const
const third = { durable: { aggregate: "projectId", version: 3 } } as const

const created = { ...Base, directory: optional(Text), repositories: Repositories }

export const Created = Event.durable({
  type: "project.created",
  ...next,
  schema: created,
  previous: [{ version: 1, schema: Schema.Struct({ ...created, repositories: StoredRepositories }) }],
})

export type Created = Event.Payload<typeof Created>

const moved = { ...Base, from: Text, to: Text, repositories: Repositories }

export const Moved = Event.durable({
  type: "project.moved",
  ...next,
  schema: moved,
  previous: [{ version: 1, schema: Schema.Struct({ ...moved, repositories: StoredRepositories }) }],
})

export type Moved = Event.Payload<typeof Moved>

const repositoriesChanged = { ...Base, repositories: Repositories }

export const RepositoriesChanged = Event.durable({
  type: "project.repositories.changed",
  ...next,
  schema: repositoriesChanged,
  previous: [
    {
      version: 1,
      type: "project.repositories_changed",
      schema: Schema.Struct({ ...repositoriesChanged, repositories: StoredRepositories }),
    },
  ],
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

const StoredSession = Schema.String.check(
  Schema.isPattern(new RegExp(`^(?:(?!\\.\\.?/)[A-Za-z0-9._-]+/)?${generatedBody("ses")}$`, "u")),
)

const Sessions = Schema.Array(StoredSession)
const Artifacts = Schema.Array(Text)

const issueCreated = {
  ...Base,
  issueId: Issue.ID,
  number: PositiveInt,
  title: Text,
  status: Issue.Status,
  sessions: Sessions,
  artifacts: Artifacts,
  actor: HistoricalActor,
}

export const HistoricalIssueCreated = Event.durable({
  type: "project.issue.created",
  ...next,
  schema: issueCreated,
  previous: [{ version: 1, schema: Schema.Struct({ ...issueCreated, actor: StoredActor }) }],
})

export const IssueCreated = Event.durable({
  type: "project.issue.created",
  ...third,
  schema: { ...issueCreated, sessions: Schema.Array(Ref), actor: Actor },
})

export type IssueCreated = Event.Payload<typeof IssueCreated>

const issueChanges = {
  ...Base,
  issueId: Issue.ID,
  title: optional(Text),
  status: optional(Issue.Status),
  artifacts: optional(Artifacts),
  actor: HistoricalActor,
}

const issueUpdated = { ...issueChanges, sessions: optional(Sessions) }

export const HistoricalIssueUpdated = Event.durable({
  type: "project.issue.updated",
  ...next,
  schema: issueUpdated,
  previous: [{ version: 1, schema: Schema.Struct({ ...issueUpdated, actor: StoredActor }) }],
})

export const IssueUpdated = Event.durable({
  type: "project.issue.updated",
  ...third,
  schema: {
    ...issueChanges,
    addSessions: optional(Schema.Array(Ref)),
    removeSessions: optional(Schema.Array(Ref)),
    actor: Actor,
  },
})

export type IssueUpdated = Event.Payload<typeof IssueUpdated>

const attentionOpened = {
  ...Base,
  attentionId: Attention.ID,
  sessionId: optional(StoredSession),
  issueId: optional(Issue.ID),
  summary: Text,
  actor: HistoricalActor,
}

export const HistoricalAttentionOpened = Event.durable({
  type: "project.attention.opened",
  ...third,
  schema: { ...attentionOpened, ui: optional(Attention.UI) },
  previous: [
    { version: 1, schema: Schema.Struct({ ...attentionOpened, actor: StoredActor }) },
    { version: 2, schema: Schema.Struct(attentionOpened) },
  ],
})

export const AttentionOpened = Event.durable({
  type: "project.attention.opened",
  durable: { aggregate: "projectId", version: 4 },
  schema: { ...attentionOpened, sessionId: optional(SessionId), ui: optional(Attention.UI), actor: Actor },
})

export type AttentionOpened = Event.Payload<typeof AttentionOpened>

const attentionUpdated = {
  ...Base,
  attentionId: Attention.ID,
  issueId: optional(Issue.ID),
  summary: Text,
  actor: HistoricalActor,
}

export const HistoricalAttentionUpdated = Event.durable({
  type: "project.attention.updated",
  ...next,
  schema: attentionUpdated,
  previous: [{ version: 1, schema: Schema.Struct({ ...attentionUpdated, actor: StoredActor }) }],
})

export const AttentionUpdated = Event.durable({
  type: "project.attention.updated",
  ...third,
  schema: { ...attentionUpdated, actor: Actor },
})

export type AttentionUpdated = Event.Payload<typeof AttentionUpdated>

const attentionResolved = {
  ...Base,
  attentionId: Attention.ID,
  reason: Attention.ResolveReason,
  actor: HistoricalActor,
}

export const HistoricalAttentionResolved = Event.durable({
  type: "project.attention.resolved",
  ...next,
  schema: attentionResolved,
  previous: [{ version: 1, schema: Schema.Struct({ ...attentionResolved, actor: StoredActor }) }],
})

export const AttentionResolved = Event.durable({
  type: "project.attention.resolved",
  ...third,
  schema: { ...attentionResolved, actor: Actor },
})

export type AttentionResolved = Event.Payload<typeof AttentionResolved>

export const Historical = Event.inventory(
  HistoricalIssueCreated,
  HistoricalIssueUpdated,
  HistoricalAttentionOpened,
  HistoricalAttentionUpdated,
  HistoricalAttentionResolved,
)

export const Internal = Event.inventory(
  IssueCreated,
  IssueUpdated,
  AttentionOpened,
  AttentionUpdated,
  AttentionResolved,
)
