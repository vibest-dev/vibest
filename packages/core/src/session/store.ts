import { type ProcessEndReason, type Sender } from "@vibest/schema/event"
import { entryLabel, SessionPrefix } from "@vibest/schema/id"
import type { Routing } from "@vibest/schema/plugin"
import { ProcessEvent } from "@vibest/schema/process-event"
import { AmbiguousSession, type ExecutionState, NoSuchSession, type HarnessId } from "@vibest/schema/session"
import { SessionEvent, type SessionStart } from "@vibest/schema/session-event"
import type { TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer, Predicate } from "effect"

import { resolveOpenAttention } from "../attention/sql.ts"
import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import {
  failureOf,
  limitFailure,
  limitText,
  type ExecutionEnd,
  type ExecutionFailure,
  type Integration,
  type NewSession,
  type ProcessStart,
  type RunBefore,
} from "../database/rows.ts"
import {
  claimedIds,
  confirm,
  confirmBatch,
  confirmTask,
  dropUnsent,
  HANDOFF_REQUEST,
  insertInboxRow,
  linkTask,
  moveInbox,
  queueInbox,
} from "../inbox/sql.ts"
import { Projectors } from "../reactor.ts"
import { ofRemote, remoteName, senderOf, type RemoteScope, type RemoteStart } from "../remote/sql.ts"
import { SessionLive } from "./live.ts"
import { type ObservedEnd } from "./replies.ts"
import { carrierSql } from "./sql-carrier.ts"
import { sessionEdges, type RunLinks } from "./sql-edges.ts"
import { sessionReads } from "./sql-reads.ts"
import {
  isLiveSession,
  allocateExecution,
  currentProcessId,
  fromOldProcess,
  openExecution,
  sessionSql,
  startedAt,
} from "./sql.ts"

export * as SessionStore from "./store.ts"

export type { SessionEdge, RunLinks } from "./sql-edges.ts"

export const LIVE_PROCESS_COUNT =
  "SELECT count(*) AS n FROM process p JOIN session s ON s.id = p.session_id AND s.process_id = p.id WHERE p.ended_at IS NULL"

export const processKey = (sessionId: string, process: number) => `${sessionId}:${process}`

export type SessionFilter = {
  readonly projectId?: string
  readonly stopped?: boolean
  readonly unarchived?: boolean
  readonly remote?: RemoteScope | undefined
  readonly waiting?: ReadonlyArray<string>
  readonly ids?: ReadonlyArray<string>
}

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const bus = yield* Bus.Service
  const { publish, afterCommit, transaction: tx } = bus
  const sessionLive = yield* SessionLive.Service
  const now = Clock.currentTimeMillis
  const moving = new Set<string>()
  const session = sessionSql(sql, bus, sessionLive, moving)

  const {
    briefs,
    afterCommitLive,
    running,
    selectSessions,
    findSession,
    currentProcess,
    latestRoot,
    workingExecutions,
    noteInput,
    accept,
    isRoot,
    endProcess,
    startProcess,
    startCandidate,
    endOther,
    strayProcesses,
    liveCandidate,
    ensureProcess,
    releaseExecution,
    finishExecution,
    recordObservedEnd,
    setStatus,
    liveSessionsAt,
    unusedId,
    fromCurrentHarness,
    canResumeConversation,
  } = session

  const roomFor = (max: number | undefined) =>
    max === undefined
      ? Effect.succeed(true)
      : sql.unsafe<{ n: number }>(LIVE_PROCESS_COUNT).pipe(Effect.map((rows) => (rows[0]?.n ?? 0) < max))

  const clearAt = (runtime: string, target: TerminalTarget, except?: string) =>
    Effect.gen(function* () {
      for (const other of yield* liveSessionsAt(runtime, target, except)) {
        yield* endProcess(other.id, "exited")
      }
    })

  const startable = sql`s.machine = '' AND s.ended_at IS NULL
    AND (s.parent_session_id IS NOT NULL OR s.origin_remote IS NOT NULL
      OR (SELECT p.end_reason FROM process p WHERE p.session_id = s.id ORDER BY p.id DESC LIMIT 1) = 'restart')
    AND NOT EXISTS (SELECT 1 FROM process p WHERE p.session_id = s.id AND p.ended_at IS NULL)`

  const pendingInput = sql`EXISTS (SELECT 1 FROM inbox m WHERE m.recipient_session_id = s.id AND m.status = 'pending'
    AND coalesce(m.request_id, '') NOT LIKE ${`${HANDOFF_REQUEST}%`}
    AND m.enqueued_at > coalesce((SELECT max(p.ended_at) FROM process p
      WHERE p.session_id = s.id AND p.end_reason = 'stopped'), -1))`

  const edges = sessionEdges(sql, bus)
  const carrier = carrierSql(sql, bus, sessionLive, session)
  const queries = sessionReads(sql)

  return {
    ...edges,
    ...queries,

    insertSession: Effect.fn("SessionStore.insertSession")(
      (
        row: Omit<NewSession, "projectId">,
        project: string,
        {
          cwd = "",
          task,
          parentSessionId,
          request,
          origin,
          links,
          away,
        }: {
          readonly cwd?: string
          readonly task?: string
          readonly parentSessionId?: string | undefined
          readonly request?: string | undefined
          readonly origin?: RemoteStart | undefined
          readonly links?: RunLinks | undefined
          readonly away?:
            | { readonly machine: string; readonly remote: string; readonly start: SessionStart }
            | undefined
        } = {},
      ): Effect.Effect<true | RunBefore | "parent-ended"> =>
        tx(
          Effect.gen(function* () {
            if (request !== undefined) {
              const before = yield* queries.runByRequest(project, request)

              if (before !== undefined) return before
            }

            if (
              parentSessionId !== undefined &&
              (yield* sql`SELECT 1 FROM session WHERE id = ${parentSessionId} AND ended_at IS NOT NULL`).length > 0
            )
              return "parent-ended" as const

            const message =
              task === undefined
                ? undefined
                : yield* queueInbox(sql, publish, {
                    recipient: row.id,
                    sender:
                      parentSessionId !== undefined
                        ? {
                            type: "agent",
                            ...((yield* senderOf(sql, parentSessionId)) ?? { session: parentSessionId }),
                          }
                        : origin?.reportTo !== undefined
                          ? {
                              type: "agent",
                              session: origin.reportTo,
                              machine: (yield* remoteName(sql, origin.remote)) ?? origin.remote,
                            }
                          : { type: "user" },
                    content: task,
                    request,
                    at: row.createdAt,
                  })

            yield* publish(
              SessionEvent.Created,
              {
                sessionId: row.id,
                project,
                agent: row.agent,
                name: row.name,
                directory: cwd,
                ...(parentSessionId !== undefined && { parent: parentSessionId }),
                ...(origin !== undefined && {
                  origin: {
                    remote: origin.remote,
                    project: origin.project,
                    ...(origin.reportTo !== undefined && { session: origin.reportTo }),
                  },
                }),
                ...(message !== undefined && { messageId: message }),
                harness: row.harnessId,
                ...(row.provider && { provider: row.provider }),
                ...(row.model && { model: row.model }),
                runtime: row.runtime,
                machine: away?.machine ?? "",
                ...(row.routing !== undefined && { routing: row.routing }),
                ...(away !== undefined && { start: away.start }),
              },
              { at: row.createdAt },
            )

            const seen = new Set<string>()

            const link = (from: string, to: string, remoteId?: string) => {
              if (remoteId === undefined && from === to) return Effect.void
              const key = `${from}\0${remoteId ?? ""}\0${to}`

              if (seen.has(key)) return Effect.void
              seen.add(key)

              return publish(
                SessionEvent.Linked,
                { sessionId: from, to, ...(remoteId !== undefined && { remote: remoteId }) },
                { at: row.createdAt },
              ).pipe(Effect.asVoid)
            }

            if (parentSessionId !== undefined) {
              yield* link(parentSessionId, row.id, away?.remote)
              yield* link(row.id, parentSessionId)
            }

            if (origin?.reportTo !== undefined) yield* link(row.id, origin.reportTo, origin.remote)

            for (const fromId of links?.from ?? []) yield* link(fromId, row.id, away?.remote)

            for (const toId of links?.to ?? []) yield* link(row.id, toId)

            for (const targetId of links?.with ?? []) {
              yield* link(targetId, row.id, away?.remote)
              yield* link(row.id, targetId)
            }

            const process =
              row.terminal === null
                ? undefined
                : yield* startProcess(
                    row.id,
                    {
                      harness: row.harnessId,
                      ...(row.provider && { provider: row.provider }),
                      ...(row.model && { model: row.model }),
                      ...(row.routing !== undefined && { routing: row.routing }),
                      runtime: row.runtime,
                      terminal: row.terminal,
                      ...(row.harnessSessionId && { resume: row.harnessSessionId }),
                    },
                    row.startedAt ?? row.createdAt,
                  )

            if (row.exitedAt !== null && process !== undefined)
              yield* publish(
                ProcessEvent.Ended,
                { sessionId: row.id, processId: process, reason: "exited" },
                { at: row.exitedAt },
              )

            if (row.executionState !== "none") {
              const execution = yield* allocateExecution(sql, publish, row.id, row.executionPromptedAt)
              yield* linkTask(sql, publish, row.id, execution, row.executionPromptedAt)

              if (row.executionState !== "open")
                yield* finishExecution(row.id, execution, { outcome: row.executionState }, row.executionPromptedAt)
            }

            yield* afterCommitLive(sessionLive.setStatus(row.id, row.status))

            return true as const
          }),
        ).pipe(Effect.orDie),
    ),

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

    newSessionId: unusedId.pipe(Effect.orDie),

    getSession: Effect.fn("SessionStore.getSession")(findSession, Effect.orDie),

    listSessions: Effect.fn("SessionStore.listSessions")((filter: SessionFilter = {}) =>
      selectSessions(
        [
          ...(filter.projectId === undefined ? [] : [sql`s.project_id = ${filter.projectId}`]),
          ...(filter.unarchived === true ? [sql`s.ended_at IS NULL`] : []),
          ...(filter.remote === undefined ? [] : [ofRemote(sql, sql`s.id`, filter.remote)]),
          ...(filter.ids === undefined ? [] : [filter.ids.length === 0 ? sql`0` : sql.in("s.id", filter.ids)]),
        ],
        filter.stopped || filter.unarchived
          ? undefined
          : sql`((${running} AND (p_id IS NOT NULL OR ended_at IS NULL)) OR ${
              (filter.waiting ?? []).length === 0 ? sql`0` : sql.in("id", filter.waiting!)
            })`,
      ).pipe(Effect.orDie),
    ),

    sessionBriefs: Effect.fn("SessionStore.sessionBriefs")(briefs, Effect.orDie),

    isRoot: Effect.fn("SessionStore.isRoot")(isRoot, Effect.orDie),

    latestRoot: Effect.fn("SessionStore.latestRoot")((projectIdValue: string) =>
      latestRoot(projectIdValue).pipe(
        Effect.map((row) =>
          row !== undefined && moving.has(row.id) && row.process !== null
            ? { ...row, process: { ...row.process, terminal: null } }
            : row,
        ),
        Effect.orDie,
      ),
    ),

    startRoot: Effect.fn("SessionStore.startRoot")(
      (
        project: string,
        harness: HarnessId,
        fresh: boolean,
        location: { readonly runtime: string; readonly target: TerminalTarget },
        start: {
          readonly provider?: string | undefined
          readonly model?: string | undefined
          readonly routing?: Routing | undefined
          readonly projectDirectory?: string | undefined
          readonly pid?: number | undefined
          readonly sessionId?: string | undefined
          readonly targetSessionId?: string | undefined
          readonly agent: string
          readonly firstInput?: string | undefined
        },
      ) =>
        Effect.gen(function* () {
          const allocated = start.sessionId ?? (yield* unusedId)

          return yield* tx(
            Effect.gen(function* () {
              const existing = fresh
                ? undefined
                : start.targetSessionId !== undefined
                  ? yield* findSession(start.targetSessionId)
                  : yield* latestRoot(project)

              const creating = existing === undefined || existing.endedAt !== null
              const targetId = creating ? allocated : existing.id

              yield* clearAt(location.runtime, location.target, targetId)
              const movingHere = moving.has(targetId)

              const at = yield* now

              const message =
                creating && start.firstInput !== undefined
                  ? yield* queueInbox(sql, publish, {
                      recipient: targetId,
                      sender: { type: "user" },
                      content: start.firstInput,
                      at,
                    })
                  : undefined

              if (creating) {
                yield* publish(
                  SessionEvent.Created,
                  {
                    sessionId: targetId,
                    project,
                    agent: start.agent,
                    name: entryLabel(start.projectDirectory ?? ""),
                    directory: start.projectDirectory ?? "",
                    ...(message !== undefined && { messageId: message }),
                    harness,
                    ...(start.provider && { provider: start.provider }),
                    ...(start.model && { model: start.model }),
                    runtime: location.runtime,
                    machine: "",
                    ...(start.routing && { routing: start.routing }),
                  },
                  { at },
                )
              }

              if (start.projectDirectory) {
                const [own] = yield* sql<{ directory: string }>`SELECT directory FROM session WHERE id = ${targetId}`

                if (own?.directory === "")
                  yield* publish(
                    SessionEvent.DirectoryChanged,
                    { sessionId: targetId, directory: start.projectDirectory },
                    { at },
                  )
              }

              const current = yield* currentProcess(targetId)

              if (current !== undefined && current.ended === null)
                yield* endProcess(targetId, movingHere ? "handoff" : "exited", at)

              const harnessSessionId = current?.harnessSessionId ?? null

              const resume =
                !creating &&
                current?.start.harness === harness &&
                harnessSessionId !== null &&
                (yield* canResumeConversation(targetId, harnessSessionId))
                  ? harnessSessionId
                  : undefined

              const processStart = {
                harness,
                ...(start.provider && { provider: start.provider }),
                ...(start.model && { model: start.model }),
                ...(start.routing && { routing: start.routing }),
                runtime: location.runtime,
                terminal: location.target,
                ...(resume !== undefined && { resume }),
                ...(start.pid !== undefined && { pid: start.pid }),
              }

              if (!creating) yield* carrier.noteEntryChoice(targetId, processStart, at)
              const process = yield* startProcess(targetId, processStart, at)

              let execution: number | undefined

              if (start.firstInput !== undefined && resume === undefined) {
                execution = yield* allocateExecution(sql, publish, targetId, at)

                if (message === undefined) {
                  const queued = yield* queueInbox(sql, publish, {
                    recipient: targetId,
                    sender: { type: "user" },
                    content: start.firstInput,
                    at,
                  })

                  yield* moveInbox(sql, bus, sql`recipient_session_id = ${targetId} AND id = ${queued}`, "delivering", {
                    execution,
                  })
                }

                yield* linkTask(sql, publish, targetId, execution, at)
              }

              yield* afterCommit(() => void moving.delete(targetId))

              return {
                sessionId: targetId,
                harnessSessionId: resume ?? null,
                projectId: project,
                process,
                ...(execution !== undefined && { execution }),
                firstInput: resume === undefined ? start.firstInput : undefined,
              }
            }),
          )
        }).pipe(Effect.orDie),
    ),

    noteConversation: Effect.fn("SessionStore.noteConversation")(session.noteConversation, tx, Effect.orDie),

    rename: Effect.fn("SessionStore.rename")(session.rename, tx, Effect.orDie),

    setStatus: Effect.fn("SessionStore.setStatus")(setStatus, tx, Effect.orDie),

    placeProcess: Effect.fn("SessionStore.placeProcess")((id: string, terminal: TerminalTarget, candidate?: number) =>
      tx(session.placeProcess(id, terminal, undefined, undefined, candidate)).pipe(Effect.orDie),
    ),

    noteIntegration: Effect.fn("SessionStore.noteIntegration")(
      (id: string, integration: Integration, process?: number) =>
        tx(
          Effect.gen(function* () {
            const current = yield* currentProcess(id)

            if (current === undefined || (process !== undefined && process !== current.id)) return false
            const known = current.integration

            if (known?.version === integration.version && known.protocol === integration.protocol) return false
            yield* publish(ProcessEvent.Updated, { sessionId: id, processId: current.id, integration })

            return true
          }),
        ).pipe(Effect.orDie),
    ),

    patchLive: Effect.fn("SessionStore.patchLive")(
      (
        id: string,
        patch: {
          readonly pid?: number | null
          readonly ready?: number | null
          readonly integration?: Integration
          readonly reporter?: number | undefined
        },
      ) =>
        tx(
          Effect.gen(function* () {
            const { ready, pid } = patch

            if (!Predicate.isNumber(ready)) {
              if (!Predicate.isNumber(pid)) return undefined
              const current = yield* currentProcess(id)

              if (current === undefined) return undefined
              yield* publish(ProcessEvent.Updated, { sessionId: id, processId: current.id, pid })

              return current.id
            }

            if (patch.reporter !== undefined && (yield* liveCandidate(id, patch.reporter))) {
              yield* publish(
                ProcessEvent.Ready,
                {
                  sessionId: id,
                  processId: patch.reporter,
                  ...(Predicate.isNumber(pid) && { pid }),
                  ...(patch.integration !== undefined && { integration: patch.integration }),
                },
                { at: ready },
              )

              return patch.reporter
            }

            const current = yield* currentProcess(id)

            if (current === undefined) return undefined

            if (!(yield* fromCurrentHarness(id, current.id, patch.reporter, pid ?? undefined))) return undefined
            const integration = patch.integration ?? current.integration

            if ((yield* openExecution(sql, id)) === undefined && (yield* sessionLive.status(id)) === "unknown")
              yield* setStatus(id, "idle")
            yield* publish(
              ProcessEvent.Ready,
              {
                sessionId: id,
                processId: current.id,
                ...(Predicate.isNumber(pid) && { pid }),
                ...(integration !== undefined && { integration }),
              },
              { at: ready },
            )

            return current.id
          }),
        ).pipe(Effect.orDie),
    ),

    readyAt: Effect.fn("SessionStore.readyAt")((id: string, process?: number) =>
      (process === undefined
        ? currentProcess(id).pipe(Effect.map((current) => current?.readyAt ?? undefined))
        : sql<{
            readyAt: number | null
          }>`SELECT ready_at FROM process WHERE session_id = ${id} AND id = ${process}`.pipe(
            Effect.map((rows) => rows[0]?.readyAt ?? undefined),
          )
      ).pipe(Effect.orDie),
    ),

    startCandidate: Effect.fn("SessionStore.startCandidate")(startCandidate, tx, Effect.orDie),

    endOther: Effect.fn("SessionStore.endOther")(endOther, tx, Effect.orDie),

    strayProcesses: strayProcesses.pipe(Effect.orDie),

    unendedProcesses: sql<{
      sessionId: string
      id: number
    }>`SELECT session_id, id FROM process WHERE ended_at IS NULL`.pipe(
      Effect.map((rows) => new Set(rows.map((row) => processKey(row.sessionId, row.id)))),
      Effect.orDie,
    ),

    switchCarrier: Effect.fn("SessionStore.switchCarrier")(carrier.switchCarrier, tx, Effect.orDie),

    startProcess: Effect.fn("SessionStore.startProcess")(ensureProcess, tx, Effect.orDie),

    endProcess: Effect.fn("SessionStore.endProcess")((id: string, reason: ProcessEndReason, process?: number) =>
      tx(endProcess(id, reason, undefined, process)).pipe(Effect.orDie),
    ),

    stopProcess: Effect.fn("SessionStore.stopProcess")((id: string, by: Sender) =>
      tx(endProcess(id, "stopped", undefined, undefined, by)).pipe(Effect.orDie),
    ),

    detachSession: Effect.fn("SessionStore.detachSession")(
      (sessionId: string, runtime: string, target: TerminalTarget) =>
        Effect.gen(function* () {
          const here = (yield* liveSessionsAt(runtime, target)).some((m) => m.id === sessionId)

          if (here) moving.add(sessionId)

          return here
        }).pipe(Effect.orDie),
    ),

    reattachSession: Effect.fn("SessionStore.reattachSession")((sessionId: string) =>
      Effect.sync(() => {
        moving.delete(sessionId)
      }),
    ),

    lastSessionAt: Effect.fn("SessionStore.lastSessionAt")(session.lastSessionAt, Effect.orDie),

    lastTerminal: Effect.fn("SessionStore.lastTerminal")(session.lastTerminal, Effect.orDie),

    lastProjectTerminal: Effect.fn("SessionStore.lastProjectTerminal")(session.lastProjectTerminal, Effect.orDie),

    processesAt: Effect.fn("SessionStore.processesAt")(session.processesAt, Effect.orDie),

    sessionMoving: Effect.fn("SessionStore.sessionMoving")((sessionId: string) =>
      Effect.sync(() => moving.has(sessionId)),
    ),

    canResumeConversation,

    openExecution: Effect.fn("SessionStore.openExecution")((id: string) => openExecution(sql, id).pipe(Effect.orDie)),
    workingExecutions: Effect.fn("SessionStore.workingExecutions")(() => workingExecutions.pipe(Effect.orDie)),

    archive: Effect.fn("SessionStore.archive")((id: string) =>
      tx(
        Effect.gen(function* () {
          const execution = yield* openExecution(sql, id)

          if (execution !== undefined)
            yield* releaseExecution(
              id,
              execution,
              (yield* startedAt(sql, id, execution)) === null ? "not_started" : "lost",
            )
          yield* session.archive(id)
        }),
      ).pipe(Effect.orDie),
    ),

    startExecution: Effect.fn("SessionStore.startExecution")((id: string, at: number) =>
      tx(
        Effect.gen(function* () {
          const open = yield* openExecution(sql, id)

          if (open !== undefined) return { execution: open, opened: false }

          return { execution: yield* allocateExecution(sql, publish, id, at), opened: true }
        }),
      ).pipe(Effect.orDie),
    ),

    acceptExecution: Effect.fn("SessionStore.acceptExecution")((id: string, execution: number) =>
      tx(
        Effect.gen(function* () {
          const accepted = yield* accept(id, execution)

          if (accepted) yield* confirmTask(sql, bus, id, execution)

          return accepted
        }),
      ).pipe(Effect.orDie),
    ),

    acceptClaim: Effect.fn("SessionStore.acceptClaim")((id: string, ids: ReadonlyArray<number>) =>
      tx(
        Effect.gen(function* () {
          const claimed = yield* claimedIds(sql, id, ids)

          if (claimed.length === 0) return undefined
          const execution = (yield* openExecution(sql, id)) ?? (yield* allocateExecution(sql, publish, id, yield* now))

          yield* accept(id, execution)
          yield* confirmBatch(sql, bus, id, execution, claimed)

          return execution
        }),
      ).pipe(Effect.orDie),
    ),

    executionAccepted: Effect.fn("SessionStore.executionAccepted")((id: string) =>
      Effect.gen(function* () {
        const execution = yield* openExecution(sql, id)

        return execution !== undefined && (yield* startedAt(sql, id, execution)) !== null
      }).pipe(Effect.orDie),
    ),

    executionWasAccepted: Effect.fn("SessionStore.executionWasAccepted")((id: string, execution: number) =>
      sql<{ ok: number }>`SELECT 1 AS ok FROM execution
        WHERE session_id = ${id} AND id = ${execution} AND (started_at IS NOT NULL OR outcome = 'completed')`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),

    admitProcess: Effect.fn("SessionStore.admitProcess")((id: string, start: ProcessStart, max: number | undefined) =>
      tx(
        Effect.gen(function* () {
          if (!(yield* roomFor(max))) return "full" as const

          if ((yield* sql`SELECT 1 FROM session s WHERE s.id = ${id} AND ${startable}`).length === 0)
            return "gone" as const

          return yield* startProcess(id, start)
        }),
      ).pipe(Effect.orDie),
    ),

    hasRoom: Effect.fn("SessionStore.hasRoom")(roomFor, Effect.orDie),

    waitQueue: Effect.fn("SessionStore.waitQueue")((id?: string) =>
      sql<{ id: string }>`SELECT s.id FROM session s
        WHERE ${id === undefined ? sql`1` : sql`s.id = ${id}`} AND ${startable} AND ${pendingInput}
        ORDER BY s.created_at, s.id`.pipe(
        Effect.map((rows) => rows.map((row) => row.id)),
        Effect.orDie,
      ),
    ),

    conversationOf: Effect.fn("SessionStore.conversationOf")((id: string, harness: string, provider: string | null) =>
      sql<{ conversation: string; lastExecution: number }>`SELECT harness_session_id AS conversation,
          (SELECT coalesce(max(e.id), 0) FROM execution e WHERE e.session_id = p.session_id AND e.process_id = p.id)
            AS last_execution
        FROM process p WHERE session_id = ${id} AND harness = ${harness} AND provider IS ${provider}
          AND harness_session_id IS NOT NULL
        ORDER BY id DESC LIMIT 1`.pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      ),
    ),

    endUnstarted: Effect.fn("SessionStore.endUnstarted")((id: string, notice?: string, process?: number) =>
      tx(
        Effect.gen(function* () {
          const live = process === undefined ? undefined : yield* currentProcess(id)

          if (process !== undefined && (live?.id !== process || live.ended !== null)) return false
          const at = yield* now
          const execution = (yield* openExecution(sql, id)) ?? (yield* allocateExecution(sql, publish, id, at))
          yield* finishExecution(id, execution, { outcome: "not_started" })
          yield* dropUnsent(sql, bus, id, "the session did not start")

          if (notice !== undefined) yield* insertInboxRow(sql, publish, { sessionId: id, message: notice })

          return process === undefined || (yield* endProcess(id, "launch_failed", at, process))
        }),
      ).pipe(Effect.orDie),
    ),

    currentProcessId: Effect.fn("SessionStore.currentProcessId")((id: string) =>
      currentProcessId(sql, id).pipe(Effect.orDie),
    ),

    closeExecution: Effect.fn("SessionStore.closeExecution")(
      (
        id: string,
        execution: number,
        status: Exclude<ExecutionState, "none" | "open">,
        options: { readonly failure?: ExecutionFailure | undefined; readonly notice?: string } = {},
      ) =>
        tx(
          Effect.gen(function* () {
            if ((yield* openExecution(sql, id)) !== execution) return false

            const closed = yield* finishExecution(id, execution, {
              outcome: status,
              ...(options.failure !== undefined && { failure: options.failure }),
            })

            if (!closed) return false

            if (status === "completed") yield* confirm(sql, bus, id, execution)

            if (options.notice !== undefined && !(yield* isRoot(id)))
              yield* insertInboxRow(sql, publish, { sessionId: id, message: options.notice })

            return true
          }),
        ).pipe(Effect.orDie),
    ),

    expireClaim: Effect.fn("SessionStore.expireClaim")((id: string, message: string) =>
      tx(
        Effect.gen(function* () {
          const claimed = yield* claimedIds(sql, id)

          if (claimed.length === 0 || (yield* openExecution(sql, id)) !== undefined) return false
          const at = yield* now
          const execution = yield* allocateExecution(sql, publish, id, at)

          for (const messageId of claimed)
            yield* publish(SessionEvent.InboxDelivering, { sessionId: id, messageId, execution }, { at })

          yield* finishExecution(id, execution, { outcome: "not_started", failure: { message } })

          if (!(yield* isRoot(id))) yield* insertInboxRow(sql, publish, { sessionId: id, message })

          return true
        }),
      ).pipe(Effect.orDie),
    ),

    executionTaken: Effect.fn("SessionStore.executionTaken")((id: string) =>
      Effect.gen(function* () {
        const execution = yield* openExecution(sql, id)

        if (execution === undefined) return false

        const [row] = yield* sql<{ taken: number }>`SELECT (t.started_at IS NOT NULL OR t.typed IS NOT NULL) AS taken
          FROM execution t WHERE t.session_id = ${id} AND t.id = ${execution}`

        return row?.taken === 1
      }).pipe(Effect.orDie),
    ),

    startObserved: Effect.fn("SessionStore.startObserved")(
      (id: string, typed: string | undefined, at: number, process?: number, _anonymous = false) =>
        tx(
          Effect.gen(function* () {
            if (!(yield* isLiveSession(sql, id)) || (yield* fromOldProcess(sql, id, process))) return

            if (typed === undefined || typed === "") return
            const open = yield* openExecution(sql, id)

            if (open === undefined) {
              yield* resolveOpenAttention(sql, publish, sql`session_id = ${id}`, "replied", { type: "user" })
              yield* allocateExecution(sql, publish, id, at, typed)
            } else yield* noteInput(id, open, typed)

            yield* setStatus(id, "working")
          }),
        ).pipe(Effect.orDie),
    ),

    endObserved: Effect.fn("SessionStore.endObserved")((id: string, end: ObservedEnd, process?: number) =>
      tx(
        Effect.gen(function* () {
          if (!(yield* isLiveSession(sql, id))) return undefined
          const current = yield* currentProcess(id)

          if (current === undefined || current.start.harness !== end.harness) return undefined

          if (end.needsReady && current.readyAt === null && process !== current.id) return undefined

          if (end.execution === undefined && process !== undefined && process !== current.id) return undefined
          const failure = end.limited ? limitFailure(end.failure ?? "", end.resetAt) : failureOf(end.failure)

          const recorded = yield* recordObservedEnd(
            id,
            {
              outcome: end.status,
              ...(failure !== undefined && { failure }),
              ...(end.conversation !== undefined && { conversation: end.conversation }),
              reply: end.reply,
            },
            end.at,
            current.id,
            end.execution,
            end.needsReady,
          )

          const updateConversation =
            end.conversation !== undefined && end.conversation !== current.harnessSessionId
              ? session.noteConversation(id, end.conversation, process)
              : Effect.void

          if (recorded === undefined || recorded.kind === "unaccepted") {
            yield* updateConversation

            return undefined
          }

          if (recorded.kind === "duplicate") {
            if (!recorded.active) yield* updateConversation

            return end.status
          }

          yield* updateConversation

          if (recorded.kind === "unmatched") {
            yield* setStatus(id, "idle")

            return undefined
          }

          if (recorded.wrote)
            yield* end.status === "completed" && !(yield* sessionLive.isPrompting(id))
              ? confirm(sql, bus, id, recorded.id)
              : confirmTask(sql, bus, id, recorded.id)

          if (!recorded.wrote || !recorded.current) return end.status

          yield* setStatus(id, "idle")

          if (end.status === "failed" && !(yield* isRoot(id)))
            yield* insertInboxRow(
              sql,
              publish,
              {
                sessionId: id,
                message:
                  failure?.kind === "limit"
                    ? `${yield* session.labelOf(id)} (${end.harness}) hit a usage limit: ${limitText(failure, end)}`
                    : `${yield* session.labelOf(id)} ended its execution with an error: ${end.failure}`,
              },
              end.at,
            )

          return end.status
        }),
      ).pipe(Effect.orDie),
    ),

    endExecution: Effect.fn("SessionStore.endExecution")(
      (id: string, end: ExecutionEnd, notice: string | undefined, at?: number) =>
        tx(
          Effect.gen(function* () {
            const stamp = at === undefined ? yield* now : Math.max(at, yield* now)
            const execution = (yield* openExecution(sql, id)) ?? (yield* allocateExecution(sql, publish, id, stamp))
            const wrote = yield* finishExecution(id, execution, end, stamp)

            if (wrote && end.outcome === "completed") yield* confirm(sql, bus, id, execution)

            if (notice !== undefined) yield* insertInboxRow(sql, publish, { sessionId: id, message: notice }, stamp)
          }),
        ).pipe(Effect.orDie),
    ),

    latestReply: Effect.fn("SessionStore.latestReply")(session.latestReply),

    projectOfSession: Effect.fn("SessionStore.projectOfSession")((sessionId: string) =>
      sql<{ project: string }>`SELECT project_id AS project FROM session WHERE id = ${sessionId}`.pipe(
        Effect.map((rows) => rows[0]?.project),
        Effect.orDie,
      ),
    ),
  }
})

export const requireSession = (store: Pick<Interface, "getSession">, id: string) =>
  Effect.flatMap(store.getSession(id), (session) =>
    session ? Effect.succeed(session) : Effect.fail(new NoSuchSession({ id, message: `no session ${id}` })),
  )

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/SessionStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node, SessionLive.node],
})
