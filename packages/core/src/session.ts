import type { ArchiveOutcome } from "@vibest/schema/archive"
import { messageOf } from "@vibest/schema/error"
import type { Actor } from "@vibest/schema/event"
import type { Issue } from "@vibest/schema/issue"
import type { SessionRefused, PluginsNotActive } from "@vibest/schema/plugin"
import {
  ExecutionAllocationFailed,
  type AmbiguousSession,
  type Session as SessionSchema,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  RuntimeUnreachable,
  SessionBusy,
  type AgentNotFound,
  HarnessUnavailable,
  type Delivery as SendDelivery,
} from "@vibest/schema/session"
import { canonicalTarget } from "@vibest/schema/terminal"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { archived, exitedAt, type SessionRow, terminalOf } from "./database/rows.ts"
import { type Accepted, Dispatch, type LinkRefused, type RunInput } from "./dispatch/dispatch.ts"
import type { Handoff } from "./dispatch/handoff-port.ts"
import { PlatformNode } from "./effect/platform.ts"
import { raisesSeen, unseenDone } from "./project/activity.ts"
import { workspaceGit } from "./project/create.ts"
import { ProjectStore } from "./project/store.ts"
import { RemoteStore } from "./remote/store.ts"
import { Runtimes, RuntimeError } from "./runtime/registry.ts"
import { Archive } from "./session/archive.ts"
import { Delivery, unreachable } from "./session/delivery.ts"
import { Launcher } from "./session/launcher.ts"
import { SessionLive } from "./session/live.ts"
import { SessionLocks } from "./session/locks.ts"
import { Reconcile } from "./session/reconcile.ts"
import type { SendRefused } from "./session/sends.ts"
import { resolveEdgeRefs } from "./session/sql-edges.ts"
import { SessionStore, type SessionFilter, requireSession } from "./session/store.ts"
import { type Outdated, Update } from "./session/update.ts"
import { gitState } from "./worktree.ts"
import { Git } from "./worktree/git.ts"

export * as Session from "./session.ts"

export {
  ExecutionAllocationFailed,
  SessionLaunchFailed,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  NotReady,
  RuntimeUnreachable,
  SessionBusy,
} from "@vibest/schema/session"

export { CONFIRM_TIMEOUT, READY_TIMEOUT, STOP_WAIT } from "./session/executions.ts"

export { HOOK_GRACE, START_TIMEOUT } from "./session/reconcile.ts"

export { defaultSessionName, type Accepted, type RunInput } from "./dispatch/dispatch.ts"

export type { HandedOff, HandoffInput } from "./dispatch/handoff-port.ts"

const LIST_CONCURRENCY = 8

const SESSION_DEPS = [
  Archive.node,
  SessionStore.node,
  Delivery.node,
  Dispatch.node,
  Git.node,
  Launcher.node,
  ProjectStore.node,
  Reconcile.node,
  RemoteStore.node,
  Runtimes.node,
  SessionLive.node,
  SessionLocks.node,
  Update.node,
  PlatformNode.childProcessSpawner,
  PlatformNode.fileSystem,
  PlatformNode.path,
] as const

const unreadableGit = (error: string): SessionSchema.Git => ({
  branch: "",
  pushed: false,
  saved: false,
  why: "",
  unknown: error,
})

const LIST_TASK = 500

const listTask = (task: string | null) =>
  task !== null && task.length > LIST_TASK ? `${task.slice(0, LIST_TASK - 1)}…` : task

const executionOf = (row: SessionRow): SessionSchema.Execution | null => {
  if (row.openExecution !== null)
    return { executionId: row.openExecution.id, outcome: null, summary: "", endedAt: null }

  const last = row.lastExecution

  return last === null
    ? null
    : {
        executionId: last.id,
        outcome: last.outcome,
        summary: last.reply?.trim().split("\n")[0] ?? "",
        endedAt: last.endedAt,
      }
}

export const stateOf = (row: SessionRow, waiting: boolean): SessionSchema.State =>
  archived(row)
    ? "archived"
    : waiting
      ? "waiting"
      : (row.process?.placedAt ?? null) !== null && exitedAt(row) === null && row.openExecution !== null
        ? "running"
        : row.process?.endReason === "stopped"
          ? "stopped"
          : "idle"

export interface Interface {
  readonly run: (
    input: RunInput,
  ) => Effect.Effect<
    Accepted,
    | ExecutionAllocationFailed
    | HarnessUnavailable
    | NoCallingSession
    | AgentNotFound
    | NoHarnessChosen
    | NoRuntime
    | SessionRefused
    | PluginsNotActive
    | SessionNotFound
    | AmbiguousSession
    | LinkRefused
    | Issue.IssueNotFound
    | Issue.AmbiguousIssue
  >
  readonly handoff: Handoff
  readonly send: (
    id: string,
    text: string,
    sender?: Actor,
    request?: string,
    delivery?: SendDelivery,
  ) => Effect.Effect<boolean, SessionNotFound>
  readonly admit: (
    sender: { readonly sessionId: string; readonly projectId: string },
    input: string,
    text: string,
    request?: string,
    delivery?: SendDelivery,
  ) => Effect.Effect<
    { readonly sessionId: string; readonly queued?: boolean },
    SessionNotFound | AmbiguousSession | SendRefused
  >
  readonly interrupt: (
    id: string,
    only?: number,
    actor?: Actor,
  ) => Effect.Effect<{ message: string }, NoRuntime | SessionNotFound | SessionBusy | RuntimeUnreachable>
  readonly archive: (
    id: string,
    options?: Archive.ArchiveOptions,
  ) => Effect.Effect<
    ArchiveOutcome | undefined,
    NoRuntime | SessionNotFound | SessionBusy | RuntimeUnreachable | RuntimeError
  >
  readonly stop: (
    id: string,
    actor: Actor,
    idleSince?: number,
  ) => Effect.Effect<
    { stopped: boolean; message: string },
    NoRuntime | SessionNotFound | SessionBusy | RuntimeUnreachable
  >
  readonly get: (id: string) => Effect.Effect<SessionSchema.Info, SessionNotFound>
  readonly result: (id: string) => Effect.Effect<SessionSchema.Result, SessionNotFound>
  readonly status: (id: string) => Effect.Effect<SessionSchema.Status, SessionNotFound>
  readonly statuses: (filter?: SessionFilter) => Effect.Effect<ReadonlyArray<SessionSchema.Status>>
  readonly read: (id: string, lines: number) => Effect.Effect<string, SessionNotFound | NoRuntime | RuntimeUnreachable>
  readonly seen: (id: string, finished: number) => Effect.Effect<void, SessionNotFound | RuntimeUnreachable>
  readonly list: (filter?: SessionFilter) => Effect.Effect<ReadonlyArray<SessionSchema.Info>>
  readonly check: (id: string, bound?: number) => Effect.Effect<void>
  readonly userPrompt: (id: string, text: string, at?: number, process?: number) => Effect.Effect<number | undefined>
  readonly typeTaken: (id: string, ids: ReadonlyArray<number>) => Effect.Effect<void>
  readonly inMemory: Effect.Effect<{
    readonly tracked: number
    readonly locks: number
    readonly reconciles: number
  }>
  readonly outdated: Effect.Effect<ReadonlyArray<Outdated>>
  readonly restart: (ids: ReadonlyArray<string>, after: number | undefined) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Sessions") {}

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const runtimes = yield* Runtimes.Service
  const sessionLive = yield* SessionLive.Service
  const locks = yield* SessionLocks.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const git = yield* Git.Service
  const projectStore = yield* ProjectStore.Service
  const remoteStore = yield* RemoteStore.Service
  const { worktreeOf } = yield* Launcher.Service
  const { send, admit, interrupt, userPrompt, typeTaken } = yield* Delivery.Service
  const reconcile = yield* Reconcile.Service
  const { run, handoff } = yield* Dispatch.Service
  const { archive, stop } = yield* Archive.Service
  const { outdated, restart } = yield* Update.Service
  const seenLocked = yield* KeyedMutex.make<string>()

  const seen = Effect.fn("Session.seen")(function* (id: string, finished: number) {
    const identity = yield* sessionStore.sessionIdentity(id)

    if (identity === undefined) return yield* new SessionNotFound({ sessionId: id, message: `no session ${id}` })
    const at = yield* sessionStore.getSession(id)
    const terminal = at === undefined ? null : terminalOf(at)

    if (terminal === null) return
    const rt = runtimes.find(terminal.runtime)

    if (rt === undefined || rt.seen === undefined || rt.see === undefined) return
    const see = rt.see
    const readSeen = rt.seen

    const unreachableSeen = (e: { readonly message: string }) =>
      new RuntimeUnreachable({ sessionId: id, message: e.message })

    yield* Effect.gen(function* () {
      const now = yield* readSeen(terminal.target).pipe(Effect.mapError(unreachableSeen))

      if (raisesSeen(now, finished)) yield* see(terminal.target, finished).pipe(Effect.mapError(unreachableSeen))
    }).pipe(seenLocked.withLock(`${terminal.runtime}\n${canonicalTarget(terminal.target)}`))
  })

  const read = Effect.fn("Session.read")(function* (id: string, lines: number) {
    const session = yield* requireSession(sessionStore, id)
    const terminal = terminalOf(session)

    if (exitedAt(session) !== null || terminal === null)
      return yield* new SessionNotFound({
        sessionId: id,
        message: `${id} has no terminal to read (it exited or never started)`,
      })
    const h = yield* runtimes.route(terminal.runtime)

    const text = yield* h
      .read(terminal.target, Math.max(1, Math.min(Math.floor(lines), 500)))
      .pipe(Effect.catchTag("RuntimeError", unreachable(session)))

    return text.trimEnd()
  })

  const oneRepository = (projectId: string) =>
    Effect.gen(function* () {
      const directory = yield* projectStore.projectDirectory(projectId)
      const repositories = yield* projectStore.projectRemote(projectId)

      if (directory === undefined || repositories.length !== 1) return undefined
      const root = repositories[0]!.path

      return (yield* fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory))) === root ? root : undefined
    })

  const readGit = (session: SessionRow, worktree: string) =>
    Effect.gen(function* () {
      if ((yield* oneRepository(session.projectId)) !== undefined)
        return (yield* gitState(worktree)) ?? unreadableGit("git cannot read it")

      const repos = yield* workspaceGit(worktree)

      if (repos) {
        const unsaved = repos.find((r) => !r.saved)

        return {
          branch: repos.map((r) => `${r.name}=${r.branch}`).join("\n"),
          pushed: repos.every((r) => r.pushed),
          saved: repos.every((r) => r.saved),
          why: unsaved ? `${unsaved.name}: ${unsaved.why}` : "",
        }
      }

      return (yield* gitState(worktree)) ?? unreadableGit("git cannot read it")
    }).pipe(Effect.catch((error) => Effect.succeed(unreadableGit(messageOf(error)))))

  const gitOf = Effect.fn("Session.git")(
    (session: SessionRow) =>
      worktreeOf(session).pipe(
        Effect.flatMap((worktree) => readGit(session, worktree)),
        Effect.catchTag("SessionNotFound", () => Effect.succeed(null)),
      ),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.provideService(Git.Service, git),
  )

  const seenOf = (row: SessionRow) => {
    const terminal = terminalOf(row)

    return terminal === null
      ? Effect.succeed(undefined)
      : runtimes.route(terminal.runtime).pipe(
          Effect.flatMap((rt) => (rt.seen === undefined ? Effect.succeed(undefined) : rt.seen(terminal.target))),
          Effect.orElseSucceed(() => undefined),
        )
  }

  const statusOf = (row: SessionRow) =>
    Effect.all([seenOf(row), gitOf(row)], { concurrency: 2 }).pipe(
      Effect.map(([seen, sessionGit]): SessionSchema.Status => ({
        sessionId: row.id,
        status: unseenDone(row.status, seen),
        finishedTurns: seen?.finishedTurns ?? null,
        git: sessionGit,
      })),
    )

  const infos = (rows: ReadonlyArray<SessionRow>, waiting: ReadonlySet<string>, cut: boolean) =>
    Effect.gen(function* () {
      const ids = rows.map((row) => row.id)
      const briefs = yield* sessionStore.sessionBriefs(ids)
      const edges = yield* sessionStore.sessionEdges(ids)
      const machineNames = new Map((yield* remoteStore.machines).map((row) => [row.machineId, row.name]))

      return yield* Effect.forEach(
        rows,
        (row) =>
          worktreeOf(row).pipe(
            Effect.orElseSucceed(() => ""),
            Effect.map((directory): SessionSchema.Info => {
              const task = briefs.get(row.id)?.task ?? null

              return {
                sessionId: row.id,
                projectId: row.projectId,
                parentSessionId: row.parentSessionId,
                title: row.title,
                agent: row.agent,
                harness: row.choice.harness,
                provider: row.choice.provider,
                model: row.choice.model,
                runtime: row.choice.runtime,
                ...(row.process?.routing && { routing: row.process.routing }),
                directory,
                terminal: terminalOf(row),
                to: resolveEdgeRefs(edges.get(row.id) ?? [], machineNames),
                task: cut ? listTask(task) : task,
                execution: executionOf(row),
                state: stateOf(row, waiting.has(row.id)),
                createdAt: row.createdAt,
                activeAt: row.lastActiveAt,
              }
            }),
          ),
        { concurrency: LIST_CONCURRENCY },
      )
    })

  const get = Effect.fn("Session.get")(function* (id: string) {
    const row = yield* requireSession(sessionStore, id)
    const waiting = new Set(yield* sessionStore.waitQueue(id))

    return (yield* infos([row], waiting, false))[0]!
  })

  const result = Effect.fn("Session.result")(function* (id: string) {
    const session = yield* get(id)

    return { session, reply: (yield* sessionStore.latestReply(id)) ?? null }
  })

  const status = Effect.fn("Session.status")((id: string) =>
    requireSession(sessionStore, id).pipe(Effect.flatMap(statusOf)),
  )

  const rowsOf = (filter: SessionFilter) =>
    Effect.gen(function* () {
      const queue = yield* sessionStore.waitQueue()
      const rows = yield* sessionStore.listSessions({ ...filter, waiting: filter.waiting ?? queue })

      return { rows, waiting: new Set(queue) }
    })

  const list = Effect.fn("Session.list")((filter: SessionFilter = {}) =>
    rowsOf(filter).pipe(Effect.flatMap(({ rows, waiting }) => infos(rows, waiting, true))),
  )

  const statuses = Effect.fn("Session.statuses")((filter: SessionFilter = {}) =>
    rowsOf(filter).pipe(
      Effect.flatMap(({ rows }) => Effect.forEach(rows, statusOf, { concurrency: LIST_CONCURRENCY })),
    ),
  )

  return Service.of({
    run,
    handoff,
    send,
    admit,
    interrupt,
    read,
    seen,
    archive,
    stop,
    get,
    result,
    status,
    statuses,
    list,
    check: reconcile.check,
    typeTaken,
    userPrompt,
    inMemory: Effect.gen(function* () {
      return {
        tracked: (yield* sessionLive.size).tracked,
        locks: yield* locks.size,
        reconciles: yield* reconcile.reconciles,
      }
    }),
    outdated,
    restart,
  })
})

export const layer = Layer.effect(Service, make)

export const deps = SESSION_DEPS

export const node = LayerNode.make({ service: Service, layer, deps: SESSION_DEPS })
