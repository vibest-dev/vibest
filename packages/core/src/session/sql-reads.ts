import { SessionPrefix } from "@vibest/schema/id"
import { AmbiguousSession, NoSuchSession } from "@vibest/schema/session"
import { SessionStart } from "@vibest/schema/session-event"
import { Effect, Match, Schema } from "effect"
import type { SqlClient } from "effect/sql"

import { decodeRoutingJson, type RunBefore } from "../database/rows.ts"
import { HANDOFF_REQUEST } from "../inbox/sql.ts"
import { ofRemote, type RemoteScope } from "../remote/sql.ts"
import { creatorOf, nearestAlive } from "./sql.ts"

const decodeStart = Schema.decodeSync(Schema.fromJsonString(SessionStart))

export type RecordEntry =
  | {
      readonly kind: "received"
      readonly at: number
      readonly from: string
      readonly content: string
    }
  | { readonly kind: "sent"; readonly at: number; readonly to: string; readonly content: string }
  | {
      readonly kind: "execution"
      readonly at: number
      readonly id: number
      readonly outcome: string
      readonly reply: string | null
      readonly failure: string | null
    }

export const senderLabel = (sender: {
  readonly type: string
  readonly session?: string | null
  readonly plugin?: string | null
}) =>
  Match.value(sender.type).pipe(
    Match.when("agent", () => `session ${sender.session ?? ""}`),
    Match.when("plugin", () => `plugin ${sender.plugin ?? ""}`),
    Match.orElse((type) => `the ${type}`),
  )

export const sessionReads = (sql: SqlClient.SqlClient) => ({
  resolveSession: Effect.fn("SessionStore.resolveSession")((input: string, scope?: RemoteScope) =>
    Effect.gen(function* () {
      if (!SessionPrefix.test(input))
        return yield* new NoSuchSession({
          id: input,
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

      if (rows.length === 0) return yield* new NoSuchSession({ id: input, message: `no session ${input}` })

      if (rows.length > 1) return yield* new AmbiguousSession({ prefix: input, matches: rows.map((r) => r.id) })

      return rows[0]!.id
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

      const [row] = yield* sql<{ name: string | null }>`SELECT name FROM session WHERE id = ${creator.local}`

      const label = row?.name ? `agent ${row.name}` : "the agent that started you"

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
            id: found.id,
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
      name: string
      directory: string
      endedAt: number | null
    }>`SELECT id, project_id, name, directory, ended_at FROM session WHERE directory != ''`.pipe(Effect.orDie),
  ),

  startedByRemote: Effect.fn("SessionStore.startedByRemote")((id: string) =>
    sql`SELECT 1 FROM session WHERE id = ${id} AND origin_remote IS NOT NULL`.pipe(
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
      const [task] = yield* sql<{ content: string }>`SELECT i.content FROM inbox i JOIN session s
          ON s.id = i.recipient_session_id AND s.message_id = i.id WHERE s.id = ${id}`

      const received = yield* sql<{
        at: number
        senderType: string
        senderSession: string | null
        senderPlugin: string | null
        content: string
      }>`SELECT m.enqueued_at AS at, m.sender_type, m.sender_session_id AS sender_session, m.sender_plugin, m.content
          FROM inbox m WHERE m.recipient_session_id = ${id} AND m.status = 'delivered'
            AND m.recipient_execution_id > ${after}
            AND m.id IS NOT (SELECT message_id FROM session WHERE id = ${id})
            AND coalesce(m.request_id, '') NOT LIKE ${`${HANDOFF_REQUEST}%`}`

      const sent = yield* sql<{ at: number; to: string; content: string }>`SELECT m.enqueued_at AS at,
          m.recipient_session_id AS "to", m.content FROM inbox m
        WHERE m.sender_type = 'agent' AND m.sender_machine IS NULL AND m.sender_session_id = ${id}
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
          from: senderLabel({ type: r.senderType, session: r.senderSession, plugin: r.senderPlugin }),
          content: r.content,
        })),
        ...sent.map((r) => ({ kind: "sent" as const, ...r })),
        ...executions.map((r) => ({ kind: "execution" as const, ...r })),
      ]

      return { task: task?.content, entries: entries.toSorted((a, b) => a.at - b.at) }
    }).pipe(Effect.orDie),
  ),

  away: Effect.fn("SessionStore.away")((id: string) =>
    sql<{
      id: string
      projectId: string
      parentId: string | null
      agent: string
      name: string
      harness: string
      provider: string | null
      model: string | null
      runtime: string
      machine: string
      start: string | null
      prompt: string | null
      first: string | null
      endedAt: number | null
    }>`SELECT s.id, s.project_id, s.parent_session_id AS parent_id, s.agent, s.name, s.harness, s.provider, s.model,
          s.runtime, s.machine, s.start, i.content AS prompt, i.status AS first, s.ended_at
        FROM session s LEFT JOIN inbox i ON i.recipient_session_id = s.id AND i.id = s.message_id
        WHERE s.id = ${id}`.pipe(
      Effect.map((rows) => {
        const row = rows[0]

        if (row === undefined) return undefined
        const { start, first, ...rest } = row

        return {
          ...rest,
          start: start === null ? {} : decodeStart(start),
          refused: first === "failed" || first === "dropped",
        }
      }),
      Effect.orDie,
    ),
  ),

  awayOn: Effect.fn("SessionStore.awayOn")((machine: string) =>
    sql<{ id: string }>`SELECT id FROM session WHERE machine = ${machine} AND ended_at IS NULL
        ORDER BY created_at, id`.pipe(
      Effect.map((rows) => rows.map((row) => row.id)),
      Effect.orDie,
    ),
  ),

  linksFrom: Effect.fn("SessionStore.linksFrom")((id: string) =>
    sql<{ session: string; remote: string }>`SELECT to_session_id AS session, to_remote_id AS remote
        FROM session_edge WHERE from_session_id = ${id}`.pipe(Effect.orDie),
  ),

  originRemote: Effect.fn("SessionStore.originRemote")((id: string) =>
    sql<{ remote: string | null }>`SELECT origin_remote AS remote FROM session WHERE id = ${id}`.pipe(
      Effect.map((rows) => rows[0]?.remote ?? undefined),
      Effect.orDie,
    ),
  ),

  replicasFrom: Effect.fn("SessionStore.replicasFrom")((remote: string) =>
    sql<{ id: string }>`SELECT id FROM session WHERE origin_remote = ${remote} AND ended_at IS NULL`.pipe(
      Effect.map((rows) => rows.map((row) => row.id)),
      Effect.orDie,
    ),
  ),

  sessionIdentity: Effect.fn("SessionStore.sessionIdentity")((id: string) =>
    sql<{
      id: string
      projectId: string
      agent: string
      directory: string
      harness: string
      parentId: string | null
    }>`SELECT a.id, a.project_id, a.agent, a.directory,
          coalesce(p.harness, '') AS harness,
          a.parent_session_id AS parent_id
        FROM session a
        LEFT JOIN process p ON p.session_id = a.id AND p.id = a.process_id
        WHERE a.id = ${id}`.pipe(
      Effect.map((rows) => rows[0]),
      Effect.orDie,
    ),
  ),
})
