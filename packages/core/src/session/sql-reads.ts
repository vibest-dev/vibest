import type { Environment } from "@vibest/schema/environment"
import type { ExecutionOutcome } from "@vibest/schema/event"
import { SessionPrefix } from "@vibest/schema/id"
import { AmbiguousSession, Session, SessionNotFound, RequestConflict } from "@vibest/schema/session"
import { Effect, Match, Schema } from "effect"
import type { SqlClient } from "effect/sql"

import { decodeRoutingJson, type RunBefore, sameEnvironment, SessionRow } from "../database/rows.ts"
import { handoffNotice, typedByPerson } from "../inbox/sql.ts"
import { caseFoldedWorktrees } from "../paths.ts"
import { ofRemote, type RemoteStart, type RemoteScope } from "../remote/sql.ts"
import { creatorOf, executionStarted, nearestAlive } from "./sql.ts"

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

export const actorLabel = (
  sender: {
    readonly type: string
    readonly sessionId?: string | null
    readonly plugin?: string | null
    readonly environmentId?: string | null
    readonly environmentName?: string | null
  },
  local: Environment.Id,
) =>
  Match.value(sender.type).pipe(
    Match.whenOr("session", "unresolved", () => {
      if (sameEnvironment(sender, local)) return `session ${sender.sessionId}`

      return sender.environmentId == null
        ? `session ${sender.sessionId} on ${sender.environmentName ?? "an unknown environment"} (unresolved)`
        : `session ${sender.sessionId} on ${sender.environmentId}`
    }),
    Match.when("plugin", () => `plugin ${sender.plugin ?? ""}`),
    Match.orElse((type) => `the ${type}`),
  )

const Identity = Schema.Struct({
  id: SessionRow.fields.id,
  projectId: SessionRow.fields.projectId,
  agent: SessionRow.fields.agent,
  directory: Schema.String,
  harness: Schema.String,
  harnessSessionId: Schema.NullOr(Schema.String),
  parentSessionId: SessionRow.fields.parentSessionId,
})

const decodeIdentity = Schema.decodeSync(Schema.UndefinedOr(Identity))

export const sessionReads = (sql: SqlClient.SqlClient, local: Environment.Id) => ({
  resolveSession: Effect.fn("SessionStore.resolveSession")((input: string, scope?: RemoteScope) =>
    Effect.gen(function* () {
      if (!SessionPrefix.test(input))
        return yield* new SessionNotFound({
          sessionId: input,
          message:
            input === "ses" || input === "ses_"
              ? `${input}: a session id (ses_…) or a unique prefix of one`
              : `No session ${input} here`,
        })

      const rows = yield* sql<{
        id: string
      }>`SELECT s.id FROM session s WHERE s.id >= ${input} AND s.id < ${`${input}~`}
          ${scope?.session === undefined ? sql`` : sql`AND ${ofRemote(sql, sql`s.id`, scope)}`} ORDER BY s.id LIMIT 11`.pipe(
        Effect.orDie,
      )

      if (rows.length === 0)
        return yield* new SessionNotFound({ sessionId: input, message: `No session ${input} here` })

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

  runByRequest: Effect.fn("SessionStore.runByRequest")(
    (project: string, request: string, parent?: string, origin?: RemoteStart) =>
      sql<{
        id: string
        harness: string | null
        provider: string | null
        model: string | null
        runtime: string | null
        routing: string | null
        creator: string | null
        originProjectId: string | null
        sourceEnvironmentId: string | null
      }>`SELECT s.id, s.harness, s.provider, s.model, s.runtime,p.routing,coalesce(s.origin_session_id,s.parent_session_id) AS creator,s.origin_project_id,i.source_environment_id FROM session s
        JOIN inbox i ON i.recipient_session_id = s.id AND i.id = s.message_id
        LEFT JOIN process p ON p.session_id = s.id AND p.id = (SELECT min(id) FROM process WHERE session_id = s.id)
      WHERE i.request_id=${request} AND i.run_project_id=${project}
        AND (i.source_environment_id=${origin?.environmentId ?? local} OR i.source_environment_id IS NULL)
      ORDER BY i.source_environment_id IS NULL DESC LIMIT 1`
        .pipe(
          Effect.orDie,
          Effect.map((rows): RunBefore | RequestConflict | undefined => {
            const found = rows[0]

            if (found === undefined) return undefined

            if (
              found.sourceEnvironmentId === null ||
              found.creator !== (origin?.sessionId ?? parent ?? null) ||
              found.originProjectId !== (origin?.projectId ?? null)
            )
              return new RequestConflict({ message: "The run request belongs to another or unresolved creator" })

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
        .pipe(
          Effect.flatMap((result) =>
            result instanceof RequestConflict ? Effect.fail(result) : Effect.succeed(result),
          ),
        ),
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
    sql`SELECT 1 FROM session WHERE id = ${id} AND origin_environment_id IS NOT NULL`.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.orDie,
    ),
  ),

  directoryRecorded: Effect.fn("SessionStore.directoryRecorded")((directory: string) =>
    (caseFoldedWorktrees
      ? sql`SELECT 1 FROM session WHERE lower(directory) = lower(${directory}) LIMIT 1`
      : sql`SELECT 1 FROM session WHERE directory = ${directory} LIMIT 1`
    ).pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.orDie,
    ),
  ),

  sessionDirectoryAround: Effect.fn("SessionStore.sessionDirectoryAround")((directory: string) =>
    sql<{ directory: string }>`SELECT directory FROM session
      WHERE directory != ''
        AND (directory = ${directory} OR substr(${directory}, 1, length(directory) + 1) = directory || '/')
      ORDER BY length(directory) DESC LIMIT 1`.pipe(
      Effect.map((rows) => rows[0]?.directory),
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

  executionsSince: Effect.fn("SessionStore.executionsSince")((id: string, since: number) =>
    sql<{
      executionId: number
      allocatedAt: number
      endedAt: number | null
      outcome: ExecutionOutcome | null
      failure: string | null
    }>`SELECT id AS "executionId", allocated_at, ended_at, outcome, failure FROM execution
        WHERE session_id = ${id} AND outcome IS NOT 'not_started' AND (ended_at IS NULL OR ended_at >= ${since})
        ORDER BY id`.pipe(Effect.orDie),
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
        sourceEnvironmentId: string | null
        senderEnvironmentName: string | null
        senderPlugin: string | null
      }>`SELECT i.text, i.sender_type, i.sender_session_id AS sender_session, i.source_environment_id,i.sender_environment_name, i.sender_plugin
          FROM inbox i JOIN session s ON s.id = i.recipient_session_id AND s.message_id = i.id WHERE s.id = ${id}`

      const received = yield* sql<{
        at: number
        senderType: string
        senderSession: string | null
        sourceEnvironmentId: string | null
        senderEnvironmentName: string | null
        senderPlugin: string | null
        text: string
      }>`SELECT m.enqueued_at AS at, m.sender_type, m.sender_session_id AS sender_session, m.source_environment_id,m.sender_environment_name,
          m.sender_plugin, m.text
          FROM inbox m WHERE m.recipient_session_id = ${id} AND m.status = 'delivered'
            AND m.recipient_execution_id > ${after}
            AND m.id IS NOT (SELECT message_id FROM session WHERE id = ${id})
            AND NOT ${handoffNotice(sql)}`

      const typed = yield* sql<{ at: number; text: string }>`SELECT e.allocated_at AS at, e.typed AS text
        FROM execution e WHERE e.session_id = ${id} AND e.id > ${after} AND ${typedByPerson(sql)}`

      const sent = yield* sql<{ at: number; to: string; text: string }>`SELECT m.enqueued_at AS at,
          m.recipient_session_id AS "to", m.text FROM inbox m
        WHERE m.sender_type = 'session' AND m.source_environment_id = ${local} AND m.sender_session_id = ${id}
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
          from: actorLabel(
            {
              type: r.senderType,
              sessionId: r.senderSession,
              environmentId: r.sourceEnvironmentId,
              environmentName: r.senderEnvironmentName,
              plugin: r.senderPlugin,
            },
            local,
          ),
          text: r.text,
        })),
        ...typed.map((r) => ({ kind: "received" as const, from: actorLabel({ type: "user" }, local), ...r })),
        ...sent.map((r) => ({ kind: "sent" as const, ...r })),
        ...executions.map((r) => ({ kind: "execution" as const, ...r })),
      ]

      return {
        task:
          task === undefined
            ? undefined
            : {
                text: task.text,
                from: actorLabel(
                  {
                    type: task.senderType,
                    sessionId: task.senderSession,
                    environmentId: task.sourceEnvironmentId,
                    environmentName: task.senderEnvironmentName,
                    plugin: task.senderPlugin,
                  },
                  local,
                ),
              },
        entries: entries.toSorted((a, b) => a.at - b.at),
      }
    }).pipe(Effect.orDie),
  ),

  linkedFromPeer: Effect.fn("SessionStore.linkedFromPeer")((peer: string, id: string) =>
    sql<{ session: string }>`SELECT to_session_id AS session FROM session_edge
      WHERE from_environment_id=${peer} AND from_session_id=${id} AND to_environment_id=${local}`.pipe(
      Effect.map((rows) => rows.map((r) => r.session)),
      Effect.orDie,
    ),
  ),

  originRemote: Effect.fn("SessionStore.originRemote")((id: string) =>
    sql<{ remote: string | null }>`SELECT origin_environment_id AS remote FROM session WHERE id = ${id}`.pipe(
      Effect.map((rows) => rows[0]?.remote ?? undefined),
      Effect.orDie,
    ),
  ),

  sessionIdentity: Effect.fn("SessionStore.sessionIdentity")((id: string) =>
    sql<typeof Identity.Encoded>`SELECT a.id, a.project_id, a.agent, a.directory,
          coalesce(p.harness, '') AS harness,
          p.harness_session_id,
          a.parent_session_id
        FROM session a
        LEFT JOIN process p ON p.session_id = a.id AND p.id = a.process_id
        WHERE a.id = ${id}`.pipe(
      Effect.map(([row]) => decodeIdentity(row)),
      Effect.orDie,
    ),
  ),

  canResumeConversation: (sessionId: string, harnessSessionId: string) =>
    sql<{ ok: number }>`SELECT EXISTS (
      SELECT 1 FROM execution t JOIN process p ON p.session_id = t.session_id AND p.id = t.process_id
      WHERE t.session_id = ${sessionId} AND ${executionStarted(sql, "t")}
        AND p.harness_session_id = ${harnessSessionId}
    ) AS ok`.pipe(
      Effect.map((rows) => rows[0]?.ok === 1),
      Effect.orDie,
    ),

  hasStartedOnHarness: (sessionId: string, harness: string, provider: string | null) =>
    sql<{ ok: number }>`SELECT EXISTS (
      SELECT 1 FROM execution t JOIN process p ON p.session_id = t.session_id AND p.id = t.process_id
      WHERE t.session_id = ${sessionId} AND p.harness = ${harness} AND p.provider IS ${provider}
        AND ${executionStarted(sql, "t")}
    ) AS ok`.pipe(
      Effect.map((rows) => rows[0]?.ok === 1),
      Effect.orDie,
    ),

  launchExecution: Effect.fn("SessionStore.launchExecution")((id: string, process: number) =>
    sql<{ id: number }>`SELECT e.id FROM execution e
      WHERE e.session_id = ${id} AND e.owner = 1 AND e.started_at IS NULL AND e.typed IS NULL
        AND e.process_id = ${process}
        AND NOT EXISTS (SELECT 1 FROM execution x WHERE x.session_id = ${id} AND x.process_id = ${process} AND x.id < e.id)`.pipe(
      Effect.map((rows) => rows[0]?.id),
      Effect.orDie,
    ),
  ),

  executionWasAccepted: Effect.fn("SessionStore.executionWasAccepted")((id: string, execution: number) =>
    sql<{ ok: number }>`SELECT 1 AS ok FROM execution e
      WHERE e.session_id = ${id} AND e.id = ${execution} AND ${executionStarted(sql, "e")}`.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.orDie,
    ),
  ),

  conversationOf: Effect.fn("SessionStore.conversationOf")((id: string, harness: string, provider: string | null) =>
    sql<{ conversation: string; lastExecution: number }>`SELECT p.harness_session_id AS conversation,
        (SELECT coalesce(max(e.id), 0) FROM execution e
          JOIN process c ON c.session_id = e.session_id AND c.id = e.process_id
          WHERE e.session_id = p.session_id AND c.harness = p.harness
            AND c.harness_session_id = p.harness_session_id AND ${executionStarted(sql, "e")}) AS last_execution
      FROM process p WHERE p.session_id = ${id} AND p.harness = ${harness} AND p.provider IS ${provider}
        AND p.harness_session_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM execution e
          JOIN process c ON c.session_id = e.session_id AND c.id = e.process_id
          WHERE e.session_id = p.session_id AND c.harness = p.harness
            AND c.harness_session_id = p.harness_session_id AND ${executionStarted(sql, "e")}
        )
      ORDER BY p.id DESC LIMIT 1`.pipe(
      Effect.map((rows) => rows[0]),
      Effect.orDie,
    ),
  ),
})
