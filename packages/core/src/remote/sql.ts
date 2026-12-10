import { type SessionActor } from "@vibest/schema/event"
import { randomId } from "@vibest/schema/id"
import { MachineEvent } from "@vibest/schema/machine-event"
import { Effect } from "effect"
import type { SqlClient, Statement } from "effect/sql"

import type { Bus } from "../bus.ts"
import { type SessionActorSql, sessionActorOfRow } from "../database/rows.ts"

export type RemoteScope = { readonly remote: string; readonly project: string; readonly session?: string }

export type MachineRow = {
  readonly name: string
  readonly target: string
  readonly machineId: string
  readonly connectedAt: number
  readonly createdAt: number
}

export type RemoteStart = {
  readonly machineId: string
  readonly projectId: string
  readonly sessionId?: string | undefined
}

export type OutboxRow = {
  readonly id: string
  readonly seq: number
  readonly sessionId: string
  readonly text: string
  readonly type: "send" | "notice"
  readonly actor: SessionActor | null
  readonly createdAt: number
  readonly recipientSessionId: string
}

export const ofRemote = (sql: SqlClient.SqlClient, session: Statement.Fragment, scope: RemoteScope) =>
  scope.session === undefined
    ? sql`EXISTS (SELECT 1 FROM session o WHERE o.id = ${session} AND o.origin_machine_id = ${scope.remote}
        AND (${scope.project} = '' OR o.origin_project_id = ${scope.project}))`
    : sql`EXISTS (WITH RECURSIVE line(id) AS (
        SELECT ${session} UNION SELECT a.parent_session_id FROM session a JOIN line ON a.id = line.id
          WHERE a.parent_session_id IS NOT NULL)
      SELECT 1 FROM session o WHERE o.id IN (SELECT id FROM line) AND o.origin_machine_id = ${scope.remote}
        AND o.origin_project_id = ${scope.project} AND o.origin_session_id = ${scope.session})`

export const queueForRemote = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  remote: string,
  recipientSession: string | null,
  row: {
    readonly sessionId: string
    readonly text: string
    readonly type: "send" | "notice"
    readonly actor?: SessionActor | undefined
    readonly at?: number
    readonly request?: string | undefined
    readonly id?: string | undefined
  },
) =>
  Effect.gen(function* () {
    if (recipientSession === null) return false

    if ((yield* sql`SELECT 1 FROM remote WHERE id = ${remote}`).length === 0) return false

    const id = row.id ?? row.request ?? randomId()

    if ((yield* sql`SELECT 1 FROM outbox WHERE id = ${id}`).length > 0) return true

    const [open] =
      row.type === "send"
        ? yield* sql<{ id: number }>`SELECT id FROM execution WHERE session_id = ${row.sessionId} AND owner = 1`
        : []

    yield* publish(
      MachineEvent.OutboxQueued,
      {
        itemId: id,
        machineId: remote,
        sessionId: row.sessionId,
        recipientSessionId: recipientSession,
        type: row.type,
        text: row.text,
        ...(row.actor !== undefined && { actor: row.actor }),
        ...(open !== undefined && { executionId: open.id }),
      },
      row.at === undefined ? undefined : { at: row.at },
    )

    return true
  })

export const sessionActorOf = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ agent: string; title: string }>`SELECT agent, title FROM session WHERE id = ${sessionId}`.pipe(
    Effect.map(([row]): SessionActor => ({
      type: "session",
      sessionId,
      ...(row !== undefined && { agent: row.agent, title: row.title }),
    })),
  )

export const remoteName = (sql: SqlClient.SqlClient, id: string) =>
  sql<{ name: string }>`SELECT name FROM machine WHERE machine_id = ${id}
    UNION ALL SELECT name FROM remote WHERE id = ${id}`.pipe(Effect.map((rows) => rows[0]?.name))

export const outboxOf = (sql: SqlClient.SqlClient, remote: string, after: number, limit: number) =>
  sql<Omit<OutboxRow, "actor"> & SessionActorSql>`SELECT o.id, o.seq, o.session_id, o.type, o.text,
      o.actor_session_id, o.actor_agent, o.actor_title, o.actor_machine, o.created_at,
      coalesce(o.recipient_session_id, s.origin_session_id) AS recipient_session_id
    FROM outbox o LEFT JOIN session s ON s.id = o.session_id
    WHERE o.machine_id = ${remote} AND o.acked_at IS NULL AND o.seq > ${after}
      AND coalesce(o.recipient_session_id, s.origin_session_id) IS NOT NULL AND o.session_id IS NOT o.recipient_session_id
    ORDER BY o.seq LIMIT ${limit}`.pipe(
    Effect.map((rows) =>
      rows.map(({ actorSessionId, actorAgent, actorTitle, actorMachine, ...row }): OutboxRow => ({
        ...row,
        actor: sessionActorOfRow({ actorSessionId, actorAgent, actorTitle, actorMachine }),
      })),
    ),
  )

export const hasRemoteItem = (sql: SqlClient.SqlClient, item: string) =>
  sql`SELECT 1 FROM inbox WHERE transfer_id = ${item}`.pipe(Effect.map((rows) => rows.length > 0))

export const listMachines = (sql: SqlClient.SqlClient) =>
  sql<MachineRow>`SELECT name, target, machine_id, connected_at, created_at FROM machine ORDER BY name`
