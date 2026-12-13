import { SessionPrefix } from "@vibest/schema/id"
import { AmbiguousSession, Session, SessionNotFound } from "@vibest/schema/session"
import { Effect, Match, Schema } from "effect"
import type { SqlClient } from "effect/sql"

import { decodeRoutingJson, type RunBefore, SessionRow } from "../database/rows.ts"
import { HANDOFF_REQUEST } from "../inbox/sql.ts"
import { ofRemote, type RemoteScope } from "../remote/sql.ts"
import { creatorOf, nearestAlive } from "./sql.ts"

export type RecordEntry =
  | {
      readonly kind: "received"
      readonly at: number
      readonly from: string
      readonly text: string
    }
  | { readonly kind: "sent"; readonly at: number; readonly to: string; readonly text: string }
  | {
      readonly kind: "execution"
      readonly at: number
      readonly id: number
      readonly outcome: string
      readonly reply: string | null
      readonly failure: string | null
    }

export const actorLabel = (sender: {
  readonly type: string
  readonly sessionId?: string | null
  readonly plugin?: string | null
  readonly machine?: string | null
}) =>
  Match.value(sender.type).pipe(
    Match.when("session", () =>
      sender.machine == null ? `session ${sender.sessionId ?? ""}` : `session ${sender.sessionId} on ${sender.machine}`,
    ),
    Match.when("plugin", () => `plugin ${sender.plugin ?? ""}`),
    Match.orElse((type) => `the ${type}`),
  )

const Identity = Schema.Struct({
  id: SessionRow.fields.id,
  projectId: SessionRow.fields.projectId,
  agent: SessionRow.fields.agent,
  directory: Schema.String,
  harness: Schema.String,
  parentSessionId: SessionRow.fields.parentSessionId,
})

const decodeIdentity = Schema.decodeSync(Schema.UndefinedOr(Identity))

export const sessionReads = (sql: SqlClient.SqlClient) => ({
  resolveSession: Effect.fn("SessionStore.resolveSession")((input: string, scope?: RemoteScope) =>
    Effect.gen(function* () {
      if (!SessionPrefix.test(input))
        return yield* new SessionNotFound({
          sessionId: input,
          message:
            input === "ses" || input === "ses_"
              ? `${input}: a session id (ses_…) or a unique prefix of one`
              : `no session ${input}`,
        })

      const rows = yield* sql<{
        id: string
      }>`SELECT s.id FROM session s WHERE s.id >= ${input} AND s.id < ${`${input}~`}
          ${scope === undefined ? sql`` : sql`AND ${ofRemote(sql, sql`s.id`, scope)}`} ORDER BY s.id LIMIT 11`.pipe(
        Effect.orDie,
      )

      if (rows.length === 0) return yield* new SessionNotFound({ sessionId: input, message: `no session ${input}` })

      if (rows.length > 1) return yield* new AmbiguousSession({ prefix: input, matches: rows.map((r) => r.id) })

      return Session.Id.make(rows[0]!.id)
    }),
  ),

  creatorOf: (id: string) => creatorOf(sql, id),

  nearestAlive: (id: string) => nearestAlive(sql, id),

  creatorLabel: Effect.fn("SessionStore.creatorLabel")((id: string) =>
    Effect.gen(function* () {
      const creator = yield* creatorOf(sql, id)

      if (creator === undefined) return undefined

      if ("remote" in creator)
        return { id: creator.session, label: "the agent that started you", remote: creator.remote }

      const [row] = yield* sql<{ title: string | null }>`SELECT title FROM session WHERE id = ${creator.local}`

      const label = row?.title ? `agent ${row.title}` : "the agent that started you"

      return { id: creator.local, label, remote: undefined }
    }).pipe(Effect.orDie),
  ),

  runByRequest: Effect.fn("SessionStore.runByRequest")((project: string, request: string) =>
    sql<{
      id: string
      harness: string | null
      provider: string | null
      model: string | null
      runtime: string | null
      routing: string | null
    }>`SELECT s.id, s.harness, s.provider, s.model, s.runtime, p.routing FROM session s
        JOIN inbox i ON i.recipient_session_id = s.id AND i.id = s.message_id
        LEFT JOIN process p ON p.session_id = s.id AND p.id = (SELECT min(id) FROM process WHERE session_id = s.id)
      WHERE i.request_id = ${request} AND s.project_id = ${project}
      ORDER BY s.created_at, s.id LIMIT 1`
      .pipe(
        Effect.map((rows): RunBefore | undefined => {
          const found = rows[0]

          if (found === undefined) return undefined

          return {
            id: Session.Id.make(found.id),
            harness: found.harness ?? "",
            provider: found.provider ?? undefined,
            model: found.model ?? undefined,
            runtime: found.runtime ?? "",
            routing: found.routing === null ? undefined : decodeRoutingJson(found.routing),
          }
        }),
      )
      .pipe(Effect.orDie),
  ),

  sessionDirectory: Effect.fn("SessionStore.sessionDirectory")((id: string) =>
    sql<{ directory: string }>`SELECT directory FROM session WHERE id = ${id}`.pipe(
      Effect.map((rows) => rows[0]?.directory),
      Effect.orDie,
    ),
  ),

  worktreeSessions: Effect.fn("SessionStore.worktreeSessions")(() =>
    sql<{
      id: string
      projectId: string
      title: string
      directory: string
      endedAt: number | null
    }>`SELECT id, project_id, title, directory, ended_at FROM session WHERE directory != ''`.pipe(Effect.orDie),
  ),

  startedByRemote: Effect.fn("SessionStore.startedByRemote")((id: string) =>
    sql`SELECT 1 FROM session WHERE id = ${id} AND origin_machine_id IS NOT NULL`.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.orDie,
    ),
  ),

  othersLiveInDirectory: Effect.fn("SessionStore.othersLiveInDirectory")((id: string) =>
    sql<{ id: string }>`SELECT o.id FROM session o JOIN session s ON s.id = ${id}
        WHERE o.id != s.id AND o.directory = s.directory AND s.directory != '' AND o.ended_at IS NULL
        ORDER BY o.id`.pipe(
      Effect.map((rows) => rows.map((r) => r.id)),
      Effect.orDie,
    ),
  ),

  earlierInDirectory: Effect.fn("SessionStore.earlierInDirectory")((id: string) =>
    sql<{ id: string }>`SELECT o.id FROM session o JOIN session s ON s.id = ${id}
        WHERE o.id != s.id AND o.directory = s.directory AND s.directory != ''
          AND (o.created_at, o.rowid) < (s.created_at, s.rowid)
        ORDER BY o.created_at, o.rowid LIMIT 1`.pipe(
      Effect.map((rows) => rows[0]?.id),
      Effect.orDie,
    ),
  ),

  sessionRecord: Effect.fn("SessionStore.sessionRecord")((id: string, after: number) =>
    Effect.gen(function* () {
      const [task] = yield* sql<{
        text: string
        senderType: string
        senderSession: string | null
        senderMachine: string | null
        senderPlugin: string | null
      }>`SELECT i.text, i.sender_type, i.sender_session_id AS sender_session, i.sender_machine, i.sender_plugin
          FROM inbox i JOIN session s ON s.id = i.recipient_session_id AND s.message_id = i.id WHERE s.id = ${id}`

      const received = yield* sql<{
        at: number
        senderType: string
        senderSession: string | null
        senderMachine: string | null
        senderPlugin: string | null
        text: string
      }>`SELECT m.enqueued_at AS at, m.sender_type, m.sender_session_id AS sender_session, m.sender_machine,
          m.sender_plugin, m.text
          FROM inbox m WHERE m.recipient_session_id = ${id} AND m.status = 'delivered'
            AND m.recipient_execution_id > ${after}
            AND m.id IS NOT (SELECT message_id FROM session WHERE id = ${id})
            AND coalesce(m.request_id, '') NOT LIKE ${`${HANDOFF_REQUEST}%`}`

      const sent = yield* sql<{ at: number; to: string; text: string }>`SELECT m.enqueued_at AS at,
          m.recipient_session_id AS "to", m.text FROM inbox m
        WHERE m.sender_type = 'session' AND m.sender_machine IS NULL AND m.sender_session_id = ${id}
          AND coalesce(m.sender_execution_id, 1) > ${after}`

      const executions = yield* sql<{
        id: number
        at: number
        outcome: string
        reply: string | null
        failure: string | null
      }>`SELECT id, ended_at AS at, outcome, reply, failure FROM execution
        WHERE session_id = ${id} AND outcome IS NOT NULL AND id > ${after}`

      const entries: Array<RecordEntry> = [
        ...received.map((r) => ({
          kind: "received" as const,
          at: r.at,
          from: actorLabel({
            type: r.senderType,
            sessionId: r.senderSession,
            machine: r.senderMachine,
            plugin: r.senderPlugin,
          }),
          text: r.text,
        })),
        ...sent.map((r) => ({ kind: "sent" as const, ...r })),
        ...executions.map((r) => ({ kind: "execution" as const, ...r })),
      ]

      return {
        task:
          task === undefined
            ? undefined
            : {
                text: task.text,
                from: actorLabel({
                  type: task.senderType,
                  sessionId: task.senderSession,
                  machine: task.senderMachine,
                  plugin: task.senderPlugin,
                }),
              },
        entries: entries.toSorted((a, b) => a.at - b.at),
      }
    }).pipe(Effect.orDie),
  ),

  linksFrom: Effect.fn("SessionStore.linksFrom")((id: string) =>
    sql<{ session: string; remote: string }>`SELECT to_session_id AS session, to_machine_id AS remote
        FROM session_edge WHERE from_session_id = ${id}`.pipe(Effect.orDie),
  ),

  originRemote: Effect.fn("SessionStore.originRemote")((id: string) =>
    sql<{ remote: string | null }>`SELECT origin_machine_id AS remote FROM session WHERE id = ${id}`.pipe(
      Effect.map((rows) => rows[0]?.remote ?? undefined),
      Effect.orDie,
    ),
  ),

  sessionIdentity: Effect.fn("SessionStore.sessionIdentity")((id: string) =>
    sql<typeof Identity.Encoded>`SELECT a.id, a.project_id, a.agent, a.directory,
          coalesce(p.harness, '') AS harness,
          a.parent_session_id
        FROM session a
        LEFT JOIN process p ON p.session_id = a.id AND p.id = a.process_id
        WHERE a.id = ${id}`.pipe(
      Effect.map(([row]) => decodeIdentity(row)),
      Effect.orDie,
    ),
  ),
})
