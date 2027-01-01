import type { Environment } from "@vibest/schema/environment"
import {
  type ExecutionObservation,
  type ExecutionOutcome,
  type ProcessEndReason,
  type Actor,
} from "@vibest/schema/event"
import type { PageRequest } from "@vibest/schema/page"
import { Routing } from "@vibest/schema/plugin"
import { ProcessEvent } from "@vibest/schema/process-event"
import type { Project } from "@vibest/schema/project"
import { type AgentStatus, Session, SessionNotFound } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { canonicalTarget, TerminalTarget } from "@vibest/schema/terminal"
import { Effect, Schema } from "effect"
import type { SecureRandom } from "effect/crypto"
import type { SqlClient, Statement } from "effect/sql"

import { resolveOpenAttention } from "../attention/sql.ts"
import { BoundProcessSchema, type Bus, SessionChanged } from "../bus.ts"
import { pageLimit } from "../database/page.ts"
import {
  archived,
  decodeRoutingJson,
  SessionRow,
  type ExecutionEnd,
  type Integration,
  type ProcessStart,
  type SessionBrief,
} from "../database/rows.ts"
import { claimedIds, handoffNotice, settleExecution } from "../inbox/sql.ts"
import { SessionLive } from "./live.ts"
import { unwrapped } from "./replies.ts"
import { EXECUTION_ENDED, type ExecutionRow, type Input, transition } from "./transition.ts"

export type Current = {
  readonly id: number
  readonly start: ProcessStart
  readonly ended: number | null
  readonly terminal: TerminalTarget | null
  readonly harnessSessionId: string | null
  readonly integration: Integration | undefined
  readonly readyAt: number | null
}

export type Creator =
  | { readonly local: Session.Id }
  | { readonly remote: Environment.Id; readonly session: Session.Id }
  | undefined

type ProcessColumns = {
  readonly id: number
  readonly harness: string
  readonly provider: string | null
  readonly model: string | null
  readonly routing: string | null
  readonly runtime: string
  readonly terminal: string | null
  readonly pid: number | null
  readonly harnessSessionId: string | null
  readonly integrationVersion: string | null
  readonly integrationProtocol: number | null
  readonly readyAt: number | null
  readonly endedAt: number | null
}

export type SessionColumns = {
  readonly id: string
  readonly projectId: string
  readonly agent: string
  readonly title: string
  readonly createdAt: number
  readonly endedAt: number | null
  readonly activeAt: number | null
  readonly cHarness: string
  readonly cProvider: string | null
  readonly cModel: string | null
  readonly cRuntime: string
  readonly pId: number | null
  readonly harness: string | null
  readonly provider: string | null
  readonly model: string | null
  readonly routing: string | null
  readonly runtime: string | null
  readonly terminal: string | null
  readonly pid: number | null
  readonly integrationVersion: string | null
  readonly integrationProtocol: number | null
  readonly harnessSessionId: string | null
  readonly placedAt: number | null
  readonly readyAt: number | null
  readonly pEnded: number | null
  readonly parentSessionId: string | null
  readonly originEnvironmentId: string | null
  readonly originSessionId: string | null
  readonly pEndReason: string | null
  readonly oId: number | null
  readonly oProcess: number | null
  readonly oAllocated: number | null
  readonly oAt: number | null
  readonly lId: number | null
  readonly lProcess: number | null
  readonly lOutcome: string | null
  readonly lAt: number | null
  readonly lEnded: number | null
  readonly lReply: string | null
  readonly lFailure: string | null
  readonly lFailureKind: string | null
  readonly needsLook: number
  readonly asks: number
}

export type Live = {
  readonly status: AgentStatus
  readonly asking: boolean
}

const NOT_LIVE: Live = { status: "unknown", asking: false }

const encodeRouting = Schema.encodeSync(Routing)

const decodeTerminalJson = Schema.decodeSync(Schema.fromJsonString(TerminalTarget))

const decodeUnknownJson = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown))

export const decodeSessions = Schema.decodeUnknownEffect(Schema.Array(SessionRow))

const routingJson = (routing: Routing | undefined) =>
  routing === undefined ? null : JSON.stringify(encodeRouting(routing))

const integrationOf = (row: Pick<SessionColumns, "integrationVersion" | "integrationProtocol">) =>
  row.integrationVersion === null || row.integrationProtocol === null
    ? undefined
    : { version: row.integrationVersion, protocol: row.integrationProtocol }

const processOf = (row: SessionColumns) =>
  row.pId === null
    ? null
    : {
        id: row.pId,
        harness: row.harness ?? "",
        provider: row.provider,
        model: row.model,
        routing: row.routing === null ? null : decodeUnknownJson(row.routing),
        runtime: row.runtime ?? "",
        terminal: row.terminal === null ? null : decodeUnknownJson(row.terminal),
        pid: row.pid,
        harnessSessionId: row.harnessSessionId,
        placedAt: row.placedAt,
        readyAt: row.readyAt,
        endedAt: row.pEnded,
        endReason: row.pEndReason,
        integration: integrationOf(row) ?? null,
      }

const openExecutionOf = (row: SessionColumns) =>
  row.oId === null ? null : { id: row.oId, process: row.oProcess, allocatedAt: row.oAllocated ?? 0, startedAt: row.oAt }

const lastExecutionOf = (row: SessionColumns) =>
  row.lId === null
    ? null
    : {
        id: row.lId,
        process: row.lProcess,
        outcome: row.lOutcome ?? "",
        startedAt: row.lAt,
        endedAt: row.lEnded,
        reply: row.lReply,
        failure:
          row.lFailure === null
            ? null
            : { message: row.lFailure, ...(row.lFailureKind !== null && { kind: row.lFailureKind }) },
      }

export const sessionOf = (row: SessionColumns, live: Live = NOT_LIVE) => ({
  id: row.id,
  projectId: row.projectId,
  agent: row.agent,
  title: row.title,
  status: live.status,
  createdAt: row.createdAt,
  lastActiveAt: row.activeAt ?? row.createdAt,
  endedAt: row.endedAt,
  parentSessionId: row.parentSessionId,
  remoteParent:
    row.originEnvironmentId === null || row.originSessionId === null
      ? null
      : { environmentId: row.originEnvironmentId, sessionId: row.originSessionId },
  choice: {
    harness: row.cHarness,
    provider: row.cProvider,
    model: row.cModel,
    runtime: row.cRuntime,
  },
  process: processOf(row),
  openExecution: openExecutionOf(row),
  lastExecution: lastExecutionOf(row),
  needsLook: row.needsLook === 1,
  asks: row.asks === 1 || live.asking,
})

const currentOf = (row: ProcessColumns): Current => {
  const terminal = row.terminal === null ? null : decodeTerminalJson(row.terminal)

  return {
    id: row.id,
    start: {
      harness: row.harness,
      ...(row.provider !== null && { provider: row.provider }),
      ...(row.model !== null && { model: row.model }),
      ...(row.routing !== null && { routing: decodeRoutingJson(row.routing) }),
      runtime: row.runtime,
      ...(terminal !== null && { terminal }),
      ...(row.pid !== null && { pid: row.pid }),
    },
    ended: row.endedAt,
    terminal,
    harnessSessionId: row.harnessSessionId,
    integration: integrationOf(row),
    readyAt: row.readyAt,
  }
}

const PROCESS_COLUMNS = `id, harness, provider, model, routing, runtime, terminal, pid, harness_session_id,
  integration_version, integration_protocol, ready_at, ended_at`

export const openExecution = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ id: number }>`SELECT id FROM execution WHERE session_id = ${sessionId} AND owner = 1`.pipe(
    Effect.map((rows) => rows[0]?.id),
  )

export const unattended = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ request: string; execution: number }>`SELECT substr(m.request_id, instr(m.request_id, 'aut:')) AS request,
      m.recipient_execution_id AS execution FROM inbox m
    WHERE m.recipient_session_id = ${sessionId}
      AND (
        (m.run_project_id IS NOT NULL AND m.request_id LIKE 'aut:%')
        OR m.request_id LIKE 'plan:%:aut:%'
        OR (
          m.request_id LIKE 'aut:%'
          AND EXISTS (
            SELECT 1 FROM automation a
            WHERE a.agent_session_id = m.recipient_session_id
              AND substr(m.request_id, 1, length(a.id) + 5) = 'aut:' || a.id || ':'
          )
        )
      )
      AND m.recipient_execution_id = (SELECT max(id) FROM execution WHERE session_id = ${sessionId})
    LIMIT 1`.pipe(Effect.map((rows) => rows[0]))

export const executionStarted = (sql: SqlClient.SqlClient, alias = "t") => {
  const column = (name: string) => sql.literal(`${alias}.${name}`)

  return sql`(${column("started_at")} IS NOT NULL OR ${column("typed")} IS NOT NULL OR ${column("outcome")} IS 'completed')`
}

export const conversationStarted = (
  sql: SqlClient.SqlClient,
  sessionId: string,
  harnessSessionId: Statement.Fragment,
) => sql`(
  EXISTS (
    SELECT 1 FROM execution t JOIN process c ON c.session_id = t.session_id AND c.id = t.process_id
    WHERE t.session_id = ${sessionId} AND ${executionStarted(sql, "t")}
      AND c.harness_session_id = ${harnessSessionId}
  )
  OR (
    EXISTS (SELECT 1 FROM session WHERE id = ${sessionId} AND parent_session_id IS NULL AND origin_environment_id IS NULL)
    AND EXISTS (SELECT 1 FROM process WHERE session_id = ${sessionId} AND harness_session_id = ${harnessSessionId})
  )
)`

export const wasTaken = (sql: SqlClient.SqlClient, id: string, execution: number) =>
  sql<{ taken: number }>`SELECT (started_at IS NOT NULL OR typed IS NOT NULL) AS taken
    FROM execution WHERE session_id = ${id} AND id = ${execution}`.pipe(Effect.map((rows) => rows[0]?.taken === 1))

export const startedAt = (sql: SqlClient.SqlClient, id: string, execution: number) =>
  sql<{ at: number | null }>`SELECT started_at AS at FROM execution
    WHERE session_id = ${id} AND id = ${execution}`.pipe(Effect.map((rows) => rows[0]?.at ?? null))

export const currentProcessId = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ id: number | null }>`SELECT process_id AS id FROM session WHERE id = ${sessionId}`.pipe(
    Effect.map((rows) => rows[0]?.id ?? undefined),
  )

export const nextExecutionId = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ id: number }>`SELECT coalesce(max(id), 0) + 1 AS id FROM execution WHERE session_id = ${sessionId}`.pipe(
    Effect.map((rows) => rows[0]?.id ?? 1),
  )

export const allocateExecution = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  sessionId: string,
  at: number,
  typed?: string,
) =>
  Effect.gen(function* () {
    const executionId = yield* nextExecutionId(sql, sessionId)
    const process = yield* currentProcessId(sql, sessionId)
    yield* publish(
      SessionEvent.ExecutionAllocated,
      {
        sessionId,
        executionId,
        ...(process !== undefined && { processId: process }),
        ...(typed !== undefined && typed !== "" && { typed }),
      },
      { at },
    )

    return executionId
  })

export const isLiveSession = (sql: SqlClient.SqlClient, id: string) =>
  sql`SELECT 1 FROM session WHERE id = ${id} AND ended_at IS NULL`.pipe(Effect.map((rows) => rows.length > 0))

export const markSeen = (sql: SqlClient.SqlClient, publish: Bus.Interface["publish"], id: string) =>
  sql`SELECT 1 FROM session WHERE id = ${id} AND needs_look = 1`.pipe(
    Effect.flatMap((rows) => (rows.length === 0 ? Effect.void : publish(SessionEvent.Seen, { sessionId: id }))),
    Effect.asVoid,
  )

export const fromOldProcess = (sql: SqlClient.SqlClient, id: string, process: number | undefined) =>
  Effect.map(currentProcessId(sql, id), (current) => process !== undefined && process !== current)

export const creatorOf = (sql: SqlClient.SqlClient, id: string): Effect.Effect<Creator> =>
  sql<{ parent: string | null; remote: Environment.Id | null; session: Session.Id | null }>`SELECT
      parent_session_id AS parent, origin_environment_id AS remote, origin_session_id AS session
    FROM session WHERE id = ${id}`.pipe(
    Effect.map(([row]): Creator => {
      if (row === undefined) return undefined

      if (row.remote !== null && row.session !== null) return { remote: row.remote, session: row.session }

      if (row.parent !== null) return { local: Session.Id.make(row.parent) }

      return undefined
    }),
    Effect.orDie,
  )

export const nearestAlive = (sql: SqlClient.SqlClient, id: string): Effect.Effect<Creator> =>
  Effect.gen(function* () {
    let current = id

    for (;;) {
      const creator = yield* creatorOf(sql, current)

      if (creator === undefined || "remote" in creator) return creator

      if (yield* isLiveSession(sql, creator.local)) return creator
      current = creator.local
    }
  }).pipe(Effect.orDie)

export const sessionSql = (
  sql: SqlClient.SqlClient,
  bus: Bus.Interface,
  sessionLive: SessionLive.Interface,
  moving: ReadonlySet<string>,
  random: SecureRandom.SecureRandom["Service"],
) => {
  const { publish } = bus

  const remember = (row: Pick<SessionRow, "id" | "status" | "endedAt">) =>
    archived(row) ? sessionLive.ended(row.id) : sessionLive.setStatus(row.id, row.status)

  const running = sql`p_ended IS NULL`

  const selectColumns = sql`s.id, s.project_id, s.agent, s.title,
    s.created_at, s.ended_at, s.active_at, s.parent_session_id, s.needs_look,
    s.origin_environment_id, s.origin_session_id,
    EXISTS (SELECT 1 FROM attention a WHERE a.session_id = s.id AND a.resolved_at IS NULL) AS asks,
    s.harness AS c_harness, s.provider AS c_provider, s.model AS c_model, s.runtime AS c_runtime,
    p.id AS p_id, p.harness, p.provider, p.model, p.routing, p.runtime, p.terminal, p.pid,
    p.integration_version, p.integration_protocol, p.harness_session_id, p.placed_at, p.ready_at,
    p.ended_at AS p_ended, p.end_reason AS p_end_reason,
    o.id AS o_id, o.process_id AS o_process, o.allocated_at AS o_allocated, o.started_at AS o_at,
    l.id AS l_id, l.process_id AS l_process, l.outcome AS l_outcome, l.started_at AS l_at,
    l.ended_at AS l_ended, l.reply AS l_reply, l.failure AS l_failure, l.failure_kind AS l_failure_kind`

  const selectRaw = (
    where: ReadonlyArray<Statement.Fragment>,
    filter?: Statement.Fragment,
    process?: number,
    page?: PageRequest,
  ) => {
    const processRef = process === undefined ? sql`s.process_id` : sql`${process}`
    const whereClause = where.length === 0 ? sql`` : sql`WHERE ${sql.and(where)}`
    const joinProcess = sql`LEFT JOIN process p ON p.session_id = s.id AND p.id = ${processRef}`

    const detailJoins = sql`${joinProcess}
        LEFT JOIN execution o ON o.session_id = s.id AND o.owner = 1
        LEFT JOIN execution l ON l.session_id = s.id AND l.id = (SELECT id FROM execution
          WHERE session_id = s.id AND outcome IS NOT NULL ORDER BY id DESC LIMIT 1)`

    if (filter === undefined && page === undefined)
      return sql<SessionColumns>`SELECT ${selectColumns} FROM session s ${detailJoins} ${whereClause} ORDER BY s.created_at, s.id`

    const pageCte =
      filter === undefined
        ? sql`SELECT s.id FROM session s ${whereClause} ORDER BY s.created_at, s.id ${pageLimit(sql, page)}`
        : sql`SELECT id FROM (SELECT s.id, s.created_at, s.ended_at, p.id AS p_id, p.ended_at AS p_ended
              FROM session s ${joinProcess} ${whereClause})
            WHERE ${filter} ORDER BY created_at, id ${pageLimit(sql, page)}`

    return sql<SessionColumns>`WITH page AS (${pageCte})
      SELECT ${selectColumns} FROM page JOIN session s ON s.id = page.id ${detailJoins} ORDER BY s.created_at, s.id`
  }

  const briefs = (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      if (ids.length === 0) return new Map<string, SessionBrief>()

      const rows = yield* sql<{ id: string; directory: string; task: string | null }>`SELECT s.id, s.directory,
          (SELECT i.text FROM inbox i WHERE i.recipient_session_id = s.id AND i.id = s.message_id) AS task
        FROM session s WHERE ${sql.in("s.id", ids)}`

      return new Map(
        rows.map((row): [string, SessionBrief] => [
          row.id,
          { directory: row.directory, task: row.task === null ? null : unwrapped(row.task) },
        ]),
      )
    })

  const selectSessions = (
    where: ReadonlyArray<Statement.Fragment>,
    filter?: Statement.Fragment,
    process?: number,
    page?: PageRequest,
  ) =>
    selectRaw(where, filter, process, page).pipe(
      Effect.flatMap((rows) =>
        Effect.forEach(rows, (row) =>
          Effect.gen(function* () {
            return sessionOf(row, {
              status: yield* sessionLive.status(row.id),
              asking: yield* sessionLive.isAsking(row.id),
            })
          }),
        ),
      ),
      Effect.flatMap(decodeSessions),
    )

  const findSession = (id: Session.Id, process?: number) =>
    selectSessions([sql`s.id = ${id}`], undefined, process).pipe(Effect.map((rows) => rows[0]))

  const currentProcess = (id: string) =>
    sql<ProcessColumns>`SELECT ${sql.literal(PROCESS_COLUMNS)} FROM process
      WHERE session_id = ${id} AND id = (SELECT process_id FROM session WHERE id = ${id})`.pipe(
      Effect.map((rows) => (rows[0] === undefined ? undefined : currentOf(rows[0]))),
    )

  const liveProcess = (id: string) =>
    sql<ProcessColumns>`SELECT ${sql.literal(PROCESS_COLUMNS)} FROM process
      WHERE session_id = ${id} AND ended_at IS NULL AND id = (SELECT process_id FROM session WHERE id = ${id})`.pipe(
      Effect.map((rows) => (rows[0] === undefined ? undefined : currentOf(rows[0]))),
    )

  const lastOpenedRoot = (project: Project.Id) =>
    sql<{ id: string }>`SELECT s.id FROM session s JOIN process p ON p.session_id = s.id
      WHERE s.project_id = ${project} AND s.parent_session_id IS NULL AND s.origin_environment_id IS NULL
        AND s.ended_at IS NULL AND p.placed_at = p.started_at
      ORDER BY p.started_at DESC, p.rowid DESC LIMIT 1`.pipe(
      Effect.flatMap((rows) =>
        rows[0] === undefined ? Effect.succeed(undefined) : findSession(Session.Id.make(rows[0].id)),
      ),
    )

  const workingExecutions = sql<{
    n: number
  }>`SELECT count(*) AS n FROM execution e JOIN session s ON s.id = e.session_id
      WHERE e.owner = 1 AND s.ended_at IS NULL`.pipe(Effect.map((rows) => rows[0]?.n ?? 0))

  const nextProcessId = (sessionId: string) =>
    sql<{ id: number }>`SELECT coalesce(max(id), 0) + 1 AS id FROM process WHERE session_id = ${sessionId}`.pipe(
      Effect.map((rows) => rows[0]?.id ?? 1),
    )

  const executionOutcome = (sessionId: string, execution: number) =>
    sql<{ outcome: string | null; started: number | null; allocated: number; process: number | null }>`SELECT
        outcome, started_at AS started, allocated_at AS allocated, process_id AS process FROM execution
      WHERE session_id = ${sessionId} AND id = ${execution}`.pipe(Effect.map((rows) => rows[0]))

  const accept = (id: string, execution: number) =>
    Effect.gen(function* () {
      if ((yield* openExecution(sql, id)) !== execution) return false

      if ((yield* startedAt(sql, id, execution)) !== null) return true
      const process = yield* currentProcessId(sql, id)
      yield* publish(SessionEvent.ExecutionStarted, {
        sessionId: id,
        executionId: execution,
        ...(process !== undefined && { processId: process }),
      })

      return true
    })

  const timed = (at: number | undefined) => (at === undefined ? undefined : { at })

  const releaseExecution = (sessionId: string, execution: number, observation: ExecutionObservation, at?: number) =>
    Effect.gen(function* () {
      const row = yield* executionOutcome(sessionId, execution)

      if (row === undefined || row.outcome !== null) return false
      yield* publish(SessionEvent.ExecutionUnresolved, { sessionId, executionId: execution, observation }, timed(at))
      yield* settleExecution(sql, bus, random, sessionId, execution, false, yield* sessionLive.archiver(sessionId))

      return true
    })

  const isRoot = (id: string) =>
    sql`SELECT 1 FROM session WHERE id = ${id} AND parent_session_id IS NULL AND origin_environment_id IS NULL`.pipe(
      Effect.map((rows) => rows.length > 0),
    )

  const returnTaken = (id: string, at?: number) =>
    Effect.gen(function* () {
      for (const messageId of yield* claimedIds(sql, id))
        yield* publish(SessionEvent.InboxDeliveryReturned, { sessionId: id, messageId }, timed(at))
    })

  const returnUnstarted = (id: string, process: number, at?: number) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ id: number }>`SELECT m.id FROM inbox m
        JOIN execution e ON e.session_id = m.recipient_session_id AND e.id = m.recipient_execution_id
        WHERE m.recipient_session_id = ${id} AND m.status = 'delivering'
          AND e.process_id = ${process} AND NOT ${executionStarted(sql, "e")}
          AND (m.id IS (SELECT message_id FROM session WHERE id = ${id}) OR ${handoffNotice(sql)})
        ORDER BY m.id`

      for (const { id: messageId } of rows)
        yield* publish(SessionEvent.InboxDeliveryReturned, { sessionId: id, messageId }, timed(at))
    })

  const endProcess = (id: string, reason: ProcessEndReason, at?: number, process?: number, actor?: Actor) =>
    Effect.gen(function* () {
      const current = yield* currentProcess(id)

      if (current === undefined || current.ended !== null || (process !== undefined && process !== current.id))
        return false

      if (reason === "launch_failed") {
        const execution = yield* openExecution(sql, id)
        const open = execution === undefined ? undefined : yield* executionOutcome(id, execution)

        if (execution !== undefined && open?.process === current.id && open.started === null)
          yield* releaseExecution(id, execution, "not_started", at)
      }

      yield* returnTaken(id, at)

      if (reason === "stopped") yield* returnUnstarted(id, current.id, at)
      yield* publish(
        ProcessEvent.Ended,
        { sessionId: id, processId: current.id, reason, ...(actor !== undefined && { actor }) },
        timed(at),
      )
      yield* bus.afterCommit(sessionLive.forgetProcess(id))

      return true
    })

  const startedChoice = (start: ProcessStart) => ({
    harness: start.harness,
    ...(start.provider && { provider: start.provider }),
    ...(start.model && { model: start.model }),
    ...(start.routing !== undefined && { routing: start.routing }),
    ...(start.resume && { harnessSessionId: start.resume }),
    runtime: start.runtime,
  })

  const sameChoice = (live: Current, start: ProcessStart) =>
    live.start.harness === start.harness &&
    live.start.provider === start.provider &&
    live.start.model === start.model &&
    live.start.runtime === start.runtime &&
    routingJson(live.start.routing) === routingJson(start.routing)

  const liveCandidate = (id: string, process: number) =>
    sql`SELECT 1 FROM process WHERE session_id = ${id} AND id = ${process} AND ended_at IS NULL
      AND id > coalesce((SELECT process_id FROM session WHERE id = ${id}), 0)`.pipe(
      Effect.map((rows) => rows.length > 0),
    )

  const placeProcess = (id: string, terminal: TerminalTarget, pid?: number, at?: number, candidate?: number) =>
    Effect.gen(function* () {
      const live =
        candidate === undefined
          ? yield* liveProcess(id)
          : (yield* liveCandidate(id, candidate))
            ? { id: candidate, terminal: null }
            : undefined

      if (live === undefined || live.terminal !== null) return undefined
      yield* publish(
        ProcessEvent.Updated,
        { sessionId: id, processId: live.id, terminal, ...(pid !== undefined && { pid }) },
        timed(at),
      )

      return live.id
    })

  const startProcess = (id: string, start: ProcessStart, at?: number) =>
    Effect.gen(function* () {
      const live = yield* liveProcess(id)
      const options = timed(at)

      if (live !== undefined && live.terminal === null && start.terminal !== undefined && sameChoice(live, start)) {
        yield* placeProcess(id, start.terminal, start.pid, at)

        if (start.resume && start.resume !== live.harnessSessionId)
          yield* publish(
            ProcessEvent.Updated,
            { sessionId: id, processId: live.id, harnessSessionId: start.resume },
            options,
          )

        return live.id
      }

      if (live !== undefined) {
        yield* returnTaken(id, at)
        yield* publish(ProcessEvent.Ended, { sessionId: id, processId: live.id, reason: "superseded" }, options)
      }

      const processId = yield* nextProcessId(id)

      yield* publish(
        ProcessEvent.Started,
        {
          sessionId: id,
          processId,
          ...startedChoice(start),
          ...(start.terminal !== undefined && { terminal: start.terminal }),
          ...(start.pid !== undefined && { pid: start.pid }),
        },
        options,
      )

      yield* bus.afterCommit(sessionLive.forgetProcess(id))

      return processId
    })

  const startCandidate = (id: string, start: ProcessStart) =>
    Effect.gen(function* () {
      const processId = yield* nextProcessId(id)

      yield* publish(ProcessEvent.Started, {
        sessionId: id,
        processId,
        ...startedChoice(start),
        candidate: true,
      })

      return processId
    })

  const endOther = (id: string, process: number, reason: ProcessEndReason, failure?: string) =>
    Effect.gen(function* () {
      const [row] = yield* sql<{ current: number | null }>`SELECT process_id AS current FROM session WHERE id = ${id}`

      if (row?.current === process) return false
      const live = yield* sql`SELECT 1 FROM process WHERE session_id = ${id} AND id = ${process} AND ended_at IS NULL`

      if (live.length === 0) return false
      yield* publish(ProcessEvent.Ended, {
        sessionId: id,
        processId: process,
        reason,
        ...(failure !== undefined && { failure }),
      })

      return true
    })

  const strayProcesses = sql<{
    sessionId: string
    process: number
    current: number | null
    runtime: string
    terminal: string | null
  }>`SELECT p.session_id, p.id AS process, s.process_id AS current, p.runtime, p.terminal FROM process p
      JOIN session s ON s.id = p.session_id
    WHERE p.ended_at IS NULL AND p.id IS NOT s.process_id`.pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        ...row,
        terminal: row.terminal === null ? null : decodeTerminalJson(row.terminal),
        candidate: row.process > (row.current ?? 0),
      })),
    ),
  )

  const ensureProcess = (id: string, start: ProcessStart) =>
    Effect.gen(function* () {
      const live = yield* liveProcess(id)

      if (live !== undefined && live.terminal === null && sameChoice(live, start)) {
        if (start.resume && start.resume !== live.harnessSessionId)
          yield* publish(ProcessEvent.Updated, { sessionId: id, processId: live.id, harnessSessionId: start.resume })

        return live.id
      }

      return yield* startProcess(id, start)
    })

  const rename = (id: string, name: string) =>
    Effect.gen(function* () {
      const [row] = yield* sql<{ title: string }>`SELECT title FROM session WHERE id = ${id}`

      if (row === undefined || row.title === name) return false
      yield* publish(SessionEvent.Renamed, { sessionId: id, title: name })

      return true
    })

  const archive = (id: string, actor?: Actor) =>
    Effect.gen(function* () {
      const [row] = yield* sql<{ endedAt: number | null }>`SELECT ended_at FROM session WHERE id = ${id}`

      if (row === undefined || row.endedAt !== null) return false
      yield* publish(SessionEvent.Archived, { sessionId: id, ...(actor !== undefined && { actor }) })
      yield* resolveOpenAttention(sql, publish, sql`session_id = ${id}`, "session_archived", { type: "vibest" })
      yield* bus.afterCommit(sessionLive.ended(id))

      return true
    })

  const noteConversation = (id: string, conversation: string, process?: number) =>
    Effect.gen(function* () {
      if (process !== undefined && (yield* liveCandidate(id, process))) {
        yield* publish(ProcessEvent.Updated, { sessionId: id, processId: process, harnessSessionId: conversation })

        return true
      }

      const current = yield* currentProcess(id)

      if (current === undefined || current.harnessSessionId === conversation) return false

      if (process !== undefined && process !== current.id) return false
      yield* publish(ProcessEvent.Updated, { sessionId: id, processId: current.id, harnessSessionId: conversation })

      return true
    })

  const finishExecution = (id: string, execution: number, end: ExecutionEnd, at?: number) =>
    Effect.gen(function* () {
      const interruption = yield* sessionLive.interruption(id)
      const { facts } = yield* applyTransition(id, { type: "closed", execution, end, at, interruption })

      return facts.length > 0
    })

  const executionRows = (sessionId: string) =>
    sql<{
      id: number
      process: number | null
      outcome: string | null
      owner: number
      started: number | null
      typed: string | null
      reply: string | null
      allocated: number
    }>`SELECT id, process_id AS process, outcome, owner, started_at AS started, typed, reply,
        allocated_at AS allocated FROM execution
      WHERE session_id = ${sessionId} ORDER BY id`.pipe(
      Effect.map((rows) =>
        rows.map((row): ExecutionRow => ({
          id: row.id,
          process: row.process,
          outcome: row.outcome,
          open: row.owner === 1,
          started: row.started !== null,
          typed: row.typed,
          reply: row.reply,
          allocatedAt: row.allocated,
        })),
      ),
    )

  const applyTransition = (id: string, input: Input) =>
    Effect.gen(function* () {
      const current = yield* currentProcess(id)
      const process = current && { id: current.id, harness: current.start.harness, readyAt: current.readyAt }
      const result = transition(id, yield* executionRows(id), process, input)

      for (const fact of result.facts) yield* publish(fact.event, fact.data, timed(fact.at))

      for (const fact of result.facts)
        if (EXECUTION_ENDED.some((event) => event === fact.event))
          yield* settleExecution(
            sql,
            bus,
            random,
            id,
            fact.data.executionId,
            fact.event === SessionEvent.ExecutionCompleted && (yield* sessionLive.isTyping(id)),
            yield* sessionLive.archiver(id),
          )

      return result
    })

  const setStatus = (id: string, status: AgentStatus) =>
    Effect.gen(function* () {
      const current = yield* findSession(Session.Id.make(id))

      if (current === undefined) return
      const lookedAtInTerminal = current.status === "done" && status === "idle"
      yield* bus.afterCommit(remember({ ...current, status }))

      if (lookedAtInTerminal) yield* markSeen(sql, publish, id)
      yield* publish(SessionChanged, { sessionId: id })
    })

  const decodeProcesses = Schema.decodeSync(Schema.Array(BoundProcessSchema))

  const processesAt = (runtime: string, target: TerminalTarget) =>
    sql<typeof BoundProcessSchema.Encoded>`SELECT s.id AS session_id, p.id AS process FROM session s
      JOIN process p ON p.session_id = s.id AND p.id = s.process_id
      WHERE p.runtime = ${runtime} AND p.terminal = ${canonicalTarget(target)} AND p.ended_at IS NULL`.pipe(
      Effect.map(decodeProcesses),
    )

  const leftTerminal = (sessionId: string, process: number) =>
    sql<{ runtime: string; terminal: string }>`SELECT p.runtime, p.terminal FROM process p
      WHERE p.session_id = ${sessionId} AND p.id = ${process} AND p.terminal IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM process o
          WHERE o.runtime = p.runtime AND o.terminal = p.terminal AND o.ended_at IS NULL)`.pipe(
      Effect.map((rows) =>
        rows[0] === undefined ? undefined : { runtime: rows[0].runtime, target: decodeTerminalJson(rows[0].terminal) },
      ),
    )

  const lastProjectTerminal = (projectId: string, runtime: string) =>
    sql<{ terminal: string }>`SELECT p.terminal FROM process p
      JOIN session s ON s.id = p.session_id
      WHERE s.project_id = ${projectId}
        AND s.origin_environment_id IS NULL
        AND p.runtime = ${runtime}
        AND p.terminal IS NOT NULL
      ORDER BY p.ended_at IS NOT NULL, p.started_at DESC, p.rowid DESC
      LIMIT 1`.pipe(
      Effect.map((rows): TerminalTarget | undefined =>
        rows[0] === undefined ? undefined : decodeTerminalJson(rows[0].terminal),
      ),
    )

  const liveSessionsAt = (runtime: string, target: TerminalTarget, except?: string) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ id: string }>`SELECT s.id FROM session s
        JOIN process p ON p.session_id = s.id AND p.id = s.process_id
        WHERE p.runtime = ${runtime} AND p.terminal = ${canonicalTarget(target)} AND p.ended_at IS NULL
          ${except === undefined ? sql`` : sql`AND s.id != ${except}`}`

      return rows.filter((r) => !moving.has(r.id))
    })

  const fromCurrentHarness = (sessionId: string, current: number, reporter?: number, pid?: number) =>
    Effect.gen(function* () {
      const processes = yield* sql<{
        id: number
        pid: number | null
        terminal: string | null
      }>`SELECT id, pid, terminal FROM process WHERE session_id = ${sessionId}`

      if (pid !== undefined && processes.some((p) => p.id !== current && p.pid === pid)) return false

      if (reporter === undefined || reporter === current) return true
      const terminalOf = (id: number) => processes.find((p) => p.id === id)?.terminal ?? null

      return pid !== undefined && terminalOf(reporter) !== null && terminalOf(reporter) === terminalOf(current)
    })

  const canResumeConversation = (sessionId: string, harnessSessionId: string) =>
    sql<{ ok: number }>`SELECT ${conversationStarted(sql, sessionId, sql`${harnessSessionId}`)} AS ok`.pipe(
      Effect.map((rows) => rows[0]?.ok === 1),
      Effect.orDie,
    )

  const hasStartedOnHarness = (sessionId: string, harness: string, provider: string | null) =>
    sql<{ ok: number }>`SELECT EXISTS (
      SELECT 1 FROM execution t JOIN process p ON p.session_id = t.session_id AND p.id = t.process_id
      WHERE t.session_id = ${sessionId} AND p.harness = ${harness} AND p.provider IS ${provider}
        AND ${executionStarted(sql, "t")}
    ) AS ok`.pipe(
      Effect.map((rows) => rows[0]?.ok === 1),
      Effect.orDie,
    )

  const executionStatus = (sessionId: string, execution: number) =>
    sql<{ outcome: ExecutionOutcome | null; started: number }>`SELECT outcome,
        ${executionStarted(sql, "e")} AS started
      FROM execution e WHERE e.session_id = ${sessionId} AND e.id = ${execution}`.pipe(
      Effect.map(([row]) =>
        row?.started === 1
          ? ("taken" as const)
          : row !== undefined && row.outcome === null
            ? ("open" as const)
            : ("ended" as const),
      ),
      Effect.orDie,
    )

  const latestReply = (sessionId: string) =>
    sql<{
      executionId: number
      outcome: typeof ExecutionOutcome.Type
      text: string | null
      failure: string | null
      endedAt: number | null
    }>`SELECT id AS "executionId", outcome, reply AS text, failure, ended_at FROM execution
      WHERE session_id = ${sessionId} AND outcome IS NOT NULL ORDER BY id DESC LIMIT 1`.pipe(
      Effect.map((rows) => rows[0]),
      Effect.orDie,
    )

  return {
    briefs,
    running,
    selectSessions,
    findSession,
    currentProcess,
    lastOpenedRoot,
    workingExecutions,
    releaseExecution,
    finishExecution,
    applyTransition,
    accept,
    isRoot,
    returnTaken,
    endProcess,
    placeProcess,
    startProcess,
    startCandidate,
    endOther,
    strayProcesses,
    liveCandidate,
    ensureProcess,
    rename,
    archive,
    noteConversation,
    setStatus,
    liveSessionsAt,
    processesAt,
    lastProjectTerminal,
    leftTerminal,
    fromCurrentHarness,
    canResumeConversation,
    hasStartedOnHarness,
    executionStatus,
    latestReply,
  }
}

export const requireSession = <A, E, R>(
  store: { readonly getSession: (id: Session.Id) => Effect.Effect<A | undefined, E, R> },
  id: Session.Id,
) =>
  Effect.flatMap(store.getSession(id), (session) =>
    session === undefined
      ? Effect.fail(new SessionNotFound({ sessionId: id, message: `No session ${id} here` }))
      : Effect.succeed(session),
  )
