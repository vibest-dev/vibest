import type { Environment } from "@vibest/schema/environment"
import { EnvironmentEvent } from "@vibest/schema/environment-event"
import { type SessionActor } from "@vibest/schema/event"
import { SessionId } from "@vibest/schema/id"
import { Effect } from "effect"
import type { SecureRandom } from "effect/crypto"
import type { SqlClient, Statement } from "effect/sql"

import type { Bus } from "../bus.ts"
import { structuredOutboxItem } from "../database/migration/environment-history.ts"
import { type SessionActorSql, sessionActorOfRow } from "../database/rows.ts"

export type RemoteScope = { readonly remote: string; readonly project: string; readonly session?: string }

export type EnvironmentRow = {
  readonly name: Environment.Name
  readonly address: Environment.Address
  readonly environmentId: Environment.Id
  readonly connectedAt: number
  readonly createdAt: number
}

export type GuestRow = {
  readonly environmentId: Environment.Id
  readonly publicKey: string
  readonly name: string
  readonly createdAt: number
}

export type PhoneRow = {
  readonly id: Environment.Id
  readonly publicKey: string
  readonly name: string
  readonly createdAt: number
  readonly usedAt: number
}

export type RemoteStart = {
  readonly environmentId: Environment.Id
  readonly projectId: string
  readonly sessionId?: SessionId | undefined
}

export type OutboxRow = {
  readonly id: string
  readonly seq: number
  readonly requestId: string | null
  readonly sessionId: string
  readonly text: string
  readonly type: "send" | "notice"
  readonly actor: SessionActor | null
  readonly createdAt: number
  readonly recipientSessionId: string
}

export const ofRemote = (sql: SqlClient.SqlClient, session: Statement.Fragment, scope: RemoteScope) =>
  scope.session !== undefined
    ? sql`EXISTS (WITH RECURSIVE line(id) AS (
        SELECT ${session} UNION SELECT a.parent_session_id FROM session a JOIN line ON a.id = line.id
          WHERE a.parent_session_id IS NOT NULL)
      SELECT 1 FROM session o WHERE o.id IN (SELECT id FROM line) AND o.origin_environment_id = ${scope.remote}
        AND o.origin_project_id = ${scope.project} AND o.origin_session_id = ${scope.session})`
    : scope.project !== ""
      ? sql`EXISTS (SELECT 1 FROM session o WHERE o.id = ${session} AND o.origin_environment_id = ${scope.remote}
          AND o.origin_project_id = ${scope.project})`
      : sql`NOT EXISTS (WITH RECURSIVE line(id) AS (
          SELECT ${session} UNION SELECT a.parent_session_id FROM session a JOIN line ON a.id = line.id
            WHERE a.parent_session_id IS NOT NULL)
        SELECT 1 FROM session o WHERE o.id IN (SELECT id FROM line) AND o.origin_environment_id IS NOT NULL
          AND o.origin_environment_id <> ${scope.remote})`

export const queueForRemote = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  random: SecureRandom.SecureRandom["Service"],
  remote: Environment.Id,
  recipientSession: string | null,
  row: {
    readonly sessionId: string
    readonly text: string
    readonly type: "send" | "notice"
    readonly actor?: SessionActor | undefined
    readonly at?: number
    readonly request?: string | undefined
  },
) =>
  Effect.gen(function* () {
    if (recipientSession === null) return false

    if ((yield* sql`SELECT 1 FROM remote WHERE id = ${remote}`).length === 0) return false

    if (
      row.type === "send" &&
      row.request !== undefined &&
      (yield* sql`SELECT 1 FROM outbox
        WHERE type='send' AND session_id=${row.sessionId} AND request_id=${row.request}`).length > 0
    )
      return true

    const [open] =
      row.type === "send"
        ? yield* sql<{ id: number }>`SELECT id FROM execution WHERE session_id = ${row.sessionId} AND owner = 1`
        : []

    yield* publish(
      EnvironmentEvent.OutboxQueued,
      {
        itemId: yield* random.uuidV4(),
        environmentId: remote,
        sessionId: SessionId.make(row.sessionId),
        recipientSessionId: SessionId.make(recipientSession),
        ...(row.request !== undefined && { requestId: row.request }),
        type: row.type,
        text: row.text,
        ...(row.actor !== undefined && { actor: row.actor }),
        ...(open !== undefined && { executionId: open.id }),
      },
      row.at === undefined ? undefined : { at: row.at },
    )

    return true
  })

export const sessionActorOf = (sql: SqlClient.SqlClient, sessionId: string, environmentId: Environment.Id) =>
  sql<{ agent: string; title: string }>`SELECT agent, title FROM session WHERE id = ${sessionId}`.pipe(
    Effect.map(([row]): SessionActor => ({
      type: "session",
      sessionId: SessionId.make(sessionId),
      environmentId,
      ...(row !== undefined && { agent: row.agent, title: row.title }),
    })),
  )

export const remoteName = (sql: SqlClient.SqlClient, id: string) =>
  sql<{ name: string }>`SELECT name FROM environment WHERE environment_id = ${id}
    UNION ALL SELECT name FROM remote WHERE id = ${id}`.pipe(Effect.map((rows) => rows[0]?.name))

const structured = (sql: SqlClient.SqlClient) => structuredOutboxItem(sql, sql`o.environment_id`, sql`o.seq`, sql`o.id`)

export const deliverableOutbox = (sql: SqlClient.SqlClient, local: Environment.Id, remote: string) => sql`
    FROM outbox o LEFT JOIN session s ON s.id = o.session_id AND s.origin_environment_id=o.environment_id
    WHERE o.environment_id = ${remote} AND o.acked_at IS NULL
      AND coalesce(o.recipient_session_id, s.origin_session_id) IS NOT NULL AND o.environment_id NOT IN ('',${local})
      AND (o.actor_session_id IS NULL OR o.actor_session_id=o.session_id) AND o.actor_environment_name IS NULL
      AND (o.session_id != coalesce(o.recipient_session_id,s.origin_session_id) OR ${structured(sql)})`

export const outboxOf = (
  sql: SqlClient.SqlClient,
  local: Environment.Id,
  remote: string,
  after: number,
  limit: number,
) =>
  sql<Omit<OutboxRow, "actor"> & SessionActorSql>`SELECT o.id, o.seq, o.session_id, o.type, o.text,
      CASE WHEN o.type='send' AND o.request_id IS NOT NULL AND ${structured(sql)} THEN o.request_id END AS request_id,
      o.actor_session_id, o.actor_agent, o.actor_title, o.actor_environment_name, o.created_at,
      coalesce(o.recipient_session_id, s.origin_session_id) AS recipient_session_id
    ${deliverableOutbox(sql, local, remote)} AND o.seq > ${after}
    ORDER BY o.seq LIMIT ${limit}`.pipe(
    Effect.map((rows) =>
      rows.map(({ actorSessionId, actorAgent, actorTitle, actorEnvironmentName, ...row }): OutboxRow => ({
        ...row,
        actor: sessionActorOfRow({ actorSessionId, actorAgent, actorTitle, actorEnvironmentName }, local),
      })),
    ),
  )

export const remoteTransfer = (sql: SqlClient.SqlClient, source: Environment.Id, item: string) =>
  sql<{ sourceEnvironmentId: string | null }>`SELECT source_environment_id FROM inbox WHERE transfer_id=${item}
    AND (source_environment_id=${source} OR source_environment_id IS NULL) ORDER BY source_environment_id IS NULL DESC LIMIT 1`.pipe(
    Effect.map(([row]) =>
      row === undefined ? undefined : row.sourceEnvironmentId === null ? ("held" as const) : ("duplicate" as const),
    ),
  )

export const readEnvironments = (sql: SqlClient.SqlClient, id?: Environment.Id) =>
  sql<
    Omit<EnvironmentRow, "address"> & { readonly target: string; readonly publicKey: string | null }
  >`SELECT name, target, public_key, environment_id, connected_at, created_at FROM environment
    WHERE ${id === undefined ? sql`1` : sql`environment_id = ${id}`} ORDER BY name,environment_id`.pipe(
    Effect.map((rows) =>
      rows.map(({ target, publicKey, ...row }): EnvironmentRow => ({
        ...row,
        address: publicKey === null ? { type: "ssh", destination: target } : { type: "iroh", publicKey, relay: target },
      })),
    ),
  )

export const readGuests = (sql: SqlClient.SqlClient) =>
  sql<GuestRow>`SELECT environment_id, public_key, name, created_at FROM guest
    WHERE kind = 'environment' ORDER BY name, id`

export const readPhones = (sql: SqlClient.SqlClient) =>
  sql<PhoneRow>`SELECT id, public_key, name, created_at, used_at FROM guest WHERE kind = 'phone' ORDER BY name, id`
