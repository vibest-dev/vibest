import type { Environment } from "@vibest/schema/environment"
import { type ProcessEndReason, type Actor } from "@vibest/schema/event"
import { entryLabel } from "@vibest/schema/id"
import type { PageRequest } from "@vibest/schema/page"
import type { Routing } from "@vibest/schema/plugin"
import { ProcessEvent } from "@vibest/schema/process-event"
import { Project } from "@vibest/schema/project"
import { Session, type RequestConflict, type ExecutionState, type HarnessId } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import type { TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer, Predicate } from "effect"
import { SecureRandom } from "effect/crypto"

import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import {
  failureOf,
  pinnedOwner,
  limitFailure,
  type ExecutionFailure,
  type Integration,
  type NewSession,
  type ProcessStart,
  type RunBefore,
} from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harnesses } from "../harness/registry.ts"
import { identifierSequence } from "../identifier.ts"
import {
  acceptableIds,
  claimedIds,
  confirmBatch,
  confirmTask,
  dropUnsent,
  HANDOFF_REQUEST,
  handoffNotice,
  insertInboxRow,
  linkLate,
  linkTask,
  moveInbox,
  queueInbox,
  queueSend,
  type Said,
  textOf,
} from "../inbox/sql.ts"
import { unarchive } from "../project/sql.ts"
import { Projectors } from "../reactor.ts"
import { ofRemote, sessionActorOf, type RemoteScope, type RemoteStart } from "../remote/sql.ts"
import { SessionLive } from "./live.ts"
import { type ObservedEnd } from "./replies.ts"
import { carrierSql } from "./sql-carrier.ts"
import { sessionEdges, type RunLinks } from "./sql-edges.ts"
import { sessionReads } from "./sql-reads.ts"
import {
  isLiveSession,
  allocateExecution,
  currentProcessId,
  markSeen,
  openExecution,
  sessionSql,
  wasTaken,
} from "./sql.ts"
import type { Input } from "./transition.ts"

export * as SessionStore from "./store.ts"

export { requireSession } from "./sql.ts"

export type { RunLinks } from "./sql-edges.ts"

export const LIVE_PROCESS_COUNT =
  "SELECT count(*) AS n FROM process p JOIN session s ON s.id = p.session_id AND s.process_id = p.id WHERE p.ended_at IS NULL"

export const processKey = (sessionId: string, process: number) => `${sessionId}:${process}`

export type RootHandoff = {
  readonly text: string
  readonly resume: string | undefined
  readonly atLaunch: boolean
}

type FirstSent = Pick<Parameters<typeof queueInbox>[2], "sender" | "request">

export type SessionSelection = {
  readonly stopped?: boolean | undefined
  readonly archived?: boolean | undefined
}

export type SessionFilter = SessionSelection & {
  readonly projectId?: string
  readonly remote?: RemoteScope | undefined
  readonly waiting?: ReadonlyArray<string>
  readonly ids?: ReadonlyArray<string>
  readonly page?: PageRequest
}

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const random = yield* SecureRandom.SecureRandom
  const bus = yield* Bus.Service
  const { publish, afterCommit, transaction: tx } = bus
  const sessionLive = yield* SessionLive.Service
  const now = Clock.currentTimeMillis
  const nextId = yield* identifierSequence("descending")

  const unusedId = Effect.gen(function* () {
    return Session.Id.make(`ses_${yield* nextId(yield* now)}`)
  })

  const moving = new Set<string>()
  const session = sessionSql(sql, bus, sessionLive, moving, random)

  const {
    briefs,
    running,
    selectSessions,
    findSession,
    currentProcess,
    lastOpenedRoot,
    workingExecutions,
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
    applyTransition,
    setStatus,
    liveSessionsAt,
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

  const startable = sql`s.ended_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM process p WHERE p.session_id = s.id AND p.ended_at IS NULL)`

  const pendingInput = sql`EXISTS (SELECT 1 FROM inbox m WHERE m.recipient_session_id = s.id AND m.status = 'pending'
    AND NOT ${handoffNotice(sql)}
    AND m.enqueued_at > coalesce((SELECT max(p.ended_at) FROM process p
      WHERE p.session_id = s.id AND p.end_reason = 'stopped'), -1))`

  const turnBegan = (id: string, input: Omit<Extract<Input, { type: "typed" }>, "type">) =>
    Effect.gen(function* () {
      if (!(yield* isLiveSession(sql, id))) return undefined
      const { verdict } = yield* applyTransition(id, { type: "typed", ...input })

      return verdict.kind === "typed" ? verdict.execution : undefined
    })

  const leftToItsStarter = (id: string) =>
    sql`SELECT 1 FROM session s WHERE s.id = ${id} AND s.needs_look = 0
      AND (s.origin_session_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM session p WHERE p.id = s.parent_session_id AND p.ended_at IS NULL))`.pipe(
      Effect.map((rows) => rows.length > 0),
    )

  const environmentId = yield* pinnedOwner(sql)
  const { notifyLinks, ...edges } = sessionEdges(sql, bus, environmentId, yield* Harnesses.Service)
  const carrier = carrierSql(sql, bus, sessionLive, session)
  const queries = sessionReads(sql, environmentId)

  return {
    environmentId,
    ...edges,
    ...queries,

    insertSession: Effect.fn("SessionStore.insertSession")(
      (
        row: Omit<NewSession, "projectId">,
        project: Project.Id,
        {
          cwd = "",
          task,
          parentSessionId,
          request,
          origin,
          links,
        }: {
          readonly cwd?: string
          readonly task?: string
          readonly parentSessionId?: Session.Id | undefined
          readonly request?: string | undefined
          readonly origin?: RemoteStart | undefined
          readonly links?: RunLinks | undefined
        } = {},
      ): Effect.Effect<true | RunBefore | "parent-ended", RequestConflict> =>
        tx(
          Effect.gen(function* () {
            if (request !== undefined) {
              const before = yield* queries.runByRequest(project, request, parentSessionId, origin)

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
                        ? yield* sessionActorOf(sql, parentSessionId, environmentId)
                        : origin?.sessionId !== undefined
                          ? {
                              type: "session",
                              sessionId: origin.sessionId,
                              environmentId: origin.environmentId,
                            }
                          : { type: "user" },
                    sourceEnvironmentId: origin?.environmentId ?? environmentId,
                    runProjectId: request === undefined ? undefined : project,
                    text: task,
                    request,
                    at: row.createdAt,
                  })

            yield* unarchive(sql, publish, project)
            yield* publish(
              SessionEvent.Created,
              {
                sessionId: row.id,
                projectId: project,
                agent: row.agent,
                title: row.name,
                directory: cwd,
                ...(parentSessionId !== undefined && { parentSessionId }),
                ...(origin !== undefined && {
                  origin: {
                    environmentId: origin.environmentId,
                    projectId: origin.projectId,
                    ...(origin.sessionId !== undefined && { sessionId: origin.sessionId }),
                  },
                }),
                ...(message !== undefined && { messageId: message }),
                harness: row.harnessId,
                ...(row.provider && { provider: row.provider }),
                ...(row.model && { model: row.model }),
                runtime: row.runtime,
                ...(row.routing !== undefined && { routing: row.routing }),
              },
              { at: row.createdAt },
            )

            const seen = new Set<string>()

            const link = (from: string, to: string, remoteId?: Environment.Id) => {
              if ((remoteId ?? environmentId) === environmentId && from === to) return Effect.void
              const key = `${from}\0${remoteId ?? ""}\0${to}`

              if (seen.has(key)) return Effect.void
              seen.add(key)

              const target = { environmentId: remoteId ?? environmentId, sessionId: Session.Id.make(to) }

              return publish(
                SessionEvent.Linked,
                {
                  sessionId: Session.Id.make(from),
                  from: { environmentId, sessionId: Session.Id.make(from) },
                  to: target,
                },
                { at: row.createdAt },
              ).pipe(
                Effect.andThen(from === row.id || from === parentSessionId ? Effect.void : notifyLinks(from, [target])),
              )
            }

            if (parentSessionId !== undefined) {
              yield* link(parentSessionId, row.id)
              yield* link(row.id, parentSessionId)
            }

            if (origin?.sessionId !== undefined) yield* link(row.id, origin.sessionId, origin.environmentId)

            for (const fromId of links?.from ?? []) yield* link(fromId, row.id)

            for (const toId of links?.to ?? []) yield* link(row.id, toId)

            for (const targetId of links?.with ?? []) {
              yield* link(targetId, row.id)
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

            yield* afterCommit(sessionLive.setStatus(row.id, row.status))

            return true as const
          }),
        ).pipe(Effect.catchTag("SqlError", Effect.die)),
    ),

    newSessionId: unusedId.pipe(Effect.orDie),

    getSession: Effect.fn("SessionStore.getSession")(findSession, Effect.orDie),

    listSessions: Effect.fn("SessionStore.listSessions")((filter: SessionFilter = {}) =>
      selectSessions(
        [
          ...(filter.projectId === undefined ? [] : [sql`s.project_id = ${filter.projectId}`]),
          ...(filter.archived === false ? [sql`s.ended_at IS NULL`] : []),
          ...(filter.remote === undefined ? [] : [ofRemote(sql, sql`s.id`, filter.remote)]),
          ...(filter.ids === undefined ? [] : [filter.ids.length === 0 ? sql`0` : sql.in("s.id", filter.ids)]),
          ...(filter.page?.after === undefined
            ? []
            : [
                sql`(s.created_at, s.id, ${environmentId}) > (${filter.page.after[0]!}, ${filter.page.after[1]!}, ${filter.page.after[2]!})`,
              ]),
        ],
        filter.stopped
          ? undefined
          : sql`((${running} AND (p_id IS NOT NULL OR ended_at IS NULL)) OR ${
              (filter.waiting ?? []).length === 0 ? sql`0` : sql.in("id", filter.waiting!)
            })`,
        undefined,
        filter.page,
      ).pipe(Effect.orDie),
    ),

    sessionBriefs: Effect.fn("SessionStore.sessionBriefs")(briefs, Effect.orDie),

    isRoot: Effect.fn("SessionStore.isRoot")(isRoot, Effect.orDie),

    lastOpenedRoot: Effect.fn("SessionStore.lastOpenedRoot")((projectIdValue: Project.Id) =>
      lastOpenedRoot(projectIdValue).pipe(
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
        project: Project.Id,
        harness: HarnessId,
        location: { readonly runtime: string; readonly target: TerminalTarget },
        start: {
          readonly provider?: string | undefined
          readonly model?: string | undefined
          readonly routing?: Routing | undefined
          readonly projectDirectory?: string | undefined
          readonly pid?: number | undefined
          readonly sessionId?: Session.Id | undefined
          readonly targetSessionId?: Session.Id | undefined
          readonly agent: string
          readonly title?: string | undefined
          readonly firstInput?: Said | undefined
          readonly message?: Said | undefined
          readonly handoff?: RootHandoff | undefined
        },
      ) =>
        Effect.gen(function* () {
          const allocated = start.sessionId === undefined ? yield* unusedId : start.sessionId

          return yield* tx(
            Effect.gen(function* () {
              yield* unarchive(sql, publish, project)

              const existing =
                start.targetSessionId === undefined ? undefined : yield* findSession(start.targetSessionId)

              const creating = existing === undefined || existing.endedAt !== null
              const targetId = creating ? allocated : existing.id

              yield* clearAt(location.runtime, location.target, targetId)
              const movingHere = moving.has(targetId)

              const at = yield* now

              const queueFirst = (said: Said, sent: FirstSent = { sender: { type: "user" } }) =>
                Effect.gen(function* () {
                  const text = yield* textOf(sql, targetId, said)

                  return { text, id: yield* queueInbox(sql, publish, { ...sent, recipient: targetId, text, at }) }
                })

              let first = creating && start.firstInput !== undefined ? yield* queueFirst(start.firstInput) : undefined

              if (creating) {
                yield* publish(
                  SessionEvent.Created,
                  {
                    sessionId: targetId,
                    projectId: project,
                    agent: start.agent,
                    title: start.title || entryLabel(start.projectDirectory ?? ""),
                    directory: start.projectDirectory ?? "",
                    ...(first !== undefined && { messageId: first.id }),
                    harness,
                    ...(start.provider && { provider: start.provider }),
                    ...(start.model && { model: start.model }),
                    runtime: location.runtime,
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

              const open = movingHere || start.handoff !== undefined ? yield* openExecution(sql, targetId) : undefined

              if (open !== undefined)
                yield* finishExecution(
                  targetId,
                  open,
                  { outcome: "interrupted", failure: { message: `moved to ${harness}` } },
                  at,
                )

              if (current !== undefined && current.ended === null)
                yield* endProcess(targetId, movingHere ? "handoff" : "exited", at)

              const harnessSessionId = current?.harnessSessionId ?? null

              const { handoff } = start

              const resume =
                handoff !== undefined
                  ? handoff.resume
                  : !creating &&
                      current?.start.harness === harness &&
                      harnessSessionId !== null &&
                      (yield* canResumeConversation(targetId, harnessSessionId))
                    ? harnessSessionId
                    : undefined

              const handedOff = handoff && {
                sender: { type: "vibest" as const },
                text: handoff.text,
                request: `${HANDOFF_REQUEST}${at}`,
              }

              const firstInput =
                handoff === undefined
                  ? resume === undefined
                    ? start.firstInput
                    : undefined
                  : handoff.atLaunch
                    ? handoff.text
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

              if (handedOff !== undefined && firstInput === undefined)
                yield* queueInbox(sql, publish, { recipient: targetId, ...handedOff, at })

              if (start.message !== undefined)
                yield* queueSend(sql, publish, targetId, { type: "user" }, yield* textOf(sql, targetId, start.message))

              let execution: number | undefined

              if (firstInput !== undefined) {
                execution = yield* allocateExecution(sql, publish, targetId, at)

                if (first === undefined) {
                  first = yield* queueFirst(firstInput, handedOff)

                  const own = sql`recipient_session_id = ${targetId} AND id = ${first.id}`
                  yield* moveInbox(sql, bus, own, "delivering", { execution })
                }

                yield* linkTask(sql, publish, targetId, execution, at)
              }

              yield* afterCommit(Effect.sync(() => void moving.delete(targetId)))

              return {
                sessionId: targetId,
                harnessSessionId: resume ?? null,
                projectId: project,
                process,
                ...(execution !== undefined && { execution }),
                firstInput: first?.text,
              } as const
            }),
          )
        }).pipe(Effect.orDie),
    ),

    noteConversation: Effect.fn("SessionStore.noteConversation")(session.noteConversation, tx, Effect.orDie),

    rename: Effect.fn("SessionStore.rename")(session.rename, tx, Effect.orDie),

    setStatus: Effect.fn("SessionStore.setStatus")(setStatus, tx, Effect.orDie),

    markSeen: Effect.fn("SessionStore.markSeen")((id: string) => markSeen(sql, publish, id), tx, Effect.orDie),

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

    stopProcess: Effect.fn("SessionStore.stopProcess")((id: string, actor: Actor) =>
      tx(endProcess(id, "stopped", undefined, undefined, actor)).pipe(Effect.orDie),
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

    lastProjectTerminal: Effect.fn("SessionStore.lastProjectTerminal")(session.lastProjectTerminal, Effect.orDie),

    leftTerminal: Effect.fn("SessionStore.leftTerminal")(session.leftTerminal, Effect.orDie),

    processesAt: Effect.fn("SessionStore.processesAt")(session.processesAt, Effect.orDie),

    sessionMoving: Effect.fn("SessionStore.sessionMoving")((sessionId: string) =>
      Effect.sync(() => moving.has(sessionId)),
    ),

    canResumeConversation,

    openExecution: Effect.fn("SessionStore.openExecution")((id: string) => openExecution(sql, id).pipe(Effect.orDie)),
    workingExecutions: Effect.fn("SessionStore.workingExecutions")(() => workingExecutions.pipe(Effect.orDie)),

    archive: Effect.fn("SessionStore.archive")((id: string, actor?: Actor) =>
      tx(
        Effect.gen(function* () {
          const execution = yield* openExecution(sql, id)

          if (execution !== undefined)
            yield* releaseExecution(id, execution, (yield* wasTaken(sql, id, execution)) ? "lost" : "not_started")
          yield* session.archive(id, actor)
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
          const claimed = yield* acceptableIds(sql, id, ids)

          if (claimed.length === 0) return undefined
          const execution = (yield* openExecution(sql, id)) ?? (yield* allocateExecution(sql, publish, id, yield* now))

          yield* accept(id, execution)
          yield* confirmBatch(sql, bus, id, execution, claimed)

          return execution
        }),
      ).pipe(Effect.orDie),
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
        Effect.map((rows) => rows.map((row) => Session.Id.make(row.id))),
        Effect.orDie,
      ),
    ),

    conversationOf: Effect.fn("SessionStore.conversationOf")((id: string, harness: string, provider: string | null) =>
      sql<{ conversation: string; lastExecution: number }>`SELECT harness_session_id AS conversation,
          (SELECT coalesce(max(e.id), 0) FROM execution e
            JOIN process c ON c.session_id = e.session_id AND c.id = e.process_id
            WHERE e.session_id = p.session_id AND c.harness = p.harness
              AND c.harness_session_id = p.harness_session_id) AS last_execution
        FROM process p WHERE session_id = ${id} AND harness = ${harness} AND provider IS ${provider}
          AND harness_session_id IS NOT NULL
        ORDER BY id DESC LIMIT 1`.pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      ),
    ),

    conversationSince: Effect.fn("SessionStore.conversationSince")((id: string, conversation: string) =>
      Effect.map(
        bus.storedOf(id, [ProcessEvent.Started, ProcessEvent.Updated]),
        (events) => events.find(({ data }) => data.harnessSessionId === conversation)?.created ?? 0,
      ),
    ),

    endUnstarted: Effect.fn("SessionStore.endUnstarted")(
      (id: string, notice?: string, process?: number, reason = "the session did not start") =>
        tx(
          Effect.gen(function* () {
            const live = process === undefined ? undefined : yield* currentProcess(id)

            if (process !== undefined && (live?.id !== process || live.ended !== null)) return false
            const at = yield* now
            const execution = (yield* openExecution(sql, id)) ?? (yield* allocateExecution(sql, publish, id, at))
            yield* finishExecution(id, execution, { outcome: "not_started" })
            yield* dropUnsent(sql, bus, id, reason)

            if (notice !== undefined) yield* insertInboxRow(sql, publish, random, { sessionId: id, text: notice })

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
        options: { readonly failure?: ExecutionFailure | undefined } = {},
      ) =>
        tx(
          Effect.gen(function* () {
            return yield* finishExecution(id, execution, {
              outcome: status,
              ...(options.failure !== undefined && { failure: options.failure }),
            })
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
            yield* publish(SessionEvent.InboxDeliveryReturned, { sessionId: id, messageId }, { at })

          yield* finishExecution(id, execution, { outcome: "not_started", failure: { message } })

          yield* insertInboxRow(sql, publish, random, { sessionId: id, text: message })

          return true
        }),
      ).pipe(Effect.orDie),
    ),

    observeExecution: Effect.fn("SessionStore.observeExecution")(
      (id: string, observation: Extract<Input, { type: "observed" }>) =>
        applyTransition(id, observation).pipe(
          Effect.map((result) => result.verdict),
          Effect.orDie,
        ),
    ),

    executionTaken: Effect.fn("SessionStore.executionTaken")((id: string) =>
      Effect.gen(function* () {
        const execution = yield* openExecution(sql, id)

        return execution !== undefined && (yield* wasTaken(sql, id, execution))
      }).pipe(Effect.orDie),
    ),

    startObserved: Effect.fn("SessionStore.startObserved")(
      (id: string, typed: string | undefined, at: number, process?: number, newTurn?: boolean) =>
        tx(
          Effect.gen(function* () {
            const open = yield* openExecution(sql, id)
            const execution = yield* turnBegan(id, { text: typed, at, reporter: process, newTurn })

            if (execution === undefined) return undefined
            yield* markSeen(sql, publish, id)

            if (typed !== undefined && execution !== open) yield* linkLate(sql, publish, id, execution, typed, at)

            return execution
          }),
        ).pipe(Effect.orDie),
    ),

    startOwnTurn: Effect.fn("SessionStore.startOwnTurn")((id: string, at: number, process?: number) =>
      tx(turnBegan(id, { text: undefined, at, reporter: process })).pipe(Effect.orDie),
    ),

    endObserved: Effect.fn("SessionStore.endObserved")((id: string, end: ObservedEnd, process?: number) =>
      tx(
        Effect.gen(function* () {
          if (!(yield* isLiveSession(sql, id))) return undefined
          const failure = end.limited ? limitFailure(end.failure ?? "", end.resetAt) : failureOf(end.failure)
          const unread = end.own === true && (yield* leftToItsStarter(id))

          const { facts, verdict } = yield* applyTransition(id, {
            type: "ended",
            harness: end.harness,
            end: { outcome: end.status, ...(failure !== undefined && { failure }), reply: end.reply },
            at: end.at,
            execution: end.execution,
            needsReady: end.needsReady,
            reporter: process,
            interruption: yield* sessionLive.interruption(id),
          })

          if (verdict.kind === "ignored") return undefined
          const current = yield* currentProcess(id)

          const updateConversation =
            end.conversation !== undefined && end.conversation !== current?.harnessSessionId
              ? session.noteConversation(id, end.conversation, process)
              : Effect.void

          if (verdict.kind === "duplicate") {
            if (!verdict.active) yield* updateConversation

            return { status: end.status, closed: false }
          }

          yield* updateConversation

          if (verdict.kind === "unmatched") return undefined

          if (verdict.kind !== "ended") return undefined
          const wrote = facts.length > 0

          if (wrote) yield* confirmTask(sql, bus, id, verdict.execution)

          if (unread) yield* markSeen(sql, publish, id)

          if (!wrote || !verdict.current) return { status: end.status, closed: false }

          return { status: end.status, closed: true }
        }),
      ).pipe(Effect.orDie),
    ),

    latestReply: Effect.fn("SessionStore.latestReply")(session.latestReply),

    projectOfSession: Effect.fn("SessionStore.projectOfSession")((sessionId: string) =>
      sql<{ project: string }>`SELECT project_id AS project FROM session WHERE id = ${sessionId}`.pipe(
        Effect.map(([row]) => (row === undefined ? undefined : Project.Id.make(row.project))),
        Effect.orDie,
      ),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node, PlatformNode.secureRandom, SessionLive.node, Harnesses.node],
})
