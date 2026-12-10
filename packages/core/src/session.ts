import type { ArchiveOutcome } from "@vibest/schema/archive"
import { messageOf } from "@vibest/schema/error"
import type { Actor } from "@vibest/schema/event"
import type { Issue } from "@vibest/schema/issue"
import type { SessionRefused, PluginsNotActive } from "@vibest/schema/plugin"
import {
  AllocationFailed,
  type AmbiguousSession,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  RuntimeUnreachable,
  SessionBusy,
  type AgentNotFound,
  HarnessUnavailable,
} from "@vibest/schema/session"
import { canonicalTarget } from "@vibest/schema/terminal"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Option, Path } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { type SessionRow, terminalOf, exitedAt } from "./database/rows.ts"
import { type Accepted, Dispatch, type LinkRefused, type RunInput } from "./dispatch/dispatch.ts"
import type { Handoff } from "./dispatch/handoff-port.ts"
import { PlatformNode } from "./effect/platform.ts"
import { raisesSeen } from "./project/activity.ts"
import { projectRoot, workspaceGit } from "./project/create.ts"
import { ProjectStore } from "./project/store.ts"
import { Runtimes, RuntimeError } from "./runtime/registry.ts"
import { Archive } from "./session/archive.ts"
import { Delivery, unreachable } from "./session/delivery.ts"
import { Launcher } from "./session/launcher.ts"
import { SessionLive } from "./session/live.ts"
import { SessionLocks } from "./session/locks.ts"
import { Reconcile } from "./session/reconcile.ts"
import type { SendRefused } from "./session/sends.ts"
import { SessionStore, type SessionFilter, requireSession } from "./session/store.ts"
import { type Outdated, Update } from "./session/update.ts"
import { gitState, mainCheckout } from "./worktree.ts"
import { Git, type GitState } from "./worktree/git.ts"

export * as Session from "./session.ts"

export {
  AllocationFailed,
  LaunchFailed,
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
  Runtimes.node,
  SessionLive.node,
  SessionLocks.node,
  Update.node,
  PlatformNode.childProcessSpawner,
  PlatformNode.fileSystem,
  PlatformNode.path,
] as const

interface SessionGit extends GitState {
  readonly unknown?: string
}

const unreadableGit = (error: string): SessionGit => ({
  branch: "",
  pushed: false,
  saved: false,
  why: "",
  unknown: error,
})

export interface SessionView extends SessionRow {
  readonly worktree: string
  readonly repositoryRoot: string | undefined
  readonly git: SessionGit | undefined
}

export interface Interface {
  readonly run: (
    input: RunInput,
  ) => Effect.Effect<
    Accepted,
    | AllocationFailed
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
    message: string,
    sender?: Actor,
    request?: string,
    steer?: boolean,
  ) => Effect.Effect<boolean, SessionNotFound>
  readonly permit: (
    sender: { readonly sessionId: string; readonly projectId: string },
    input: string,
  ) => Effect.Effect<
    { readonly id: string; readonly mine: string | undefined },
    SessionNotFound | AmbiguousSession | SendRefused
  >
  readonly admit: (
    sender: { readonly sessionId: string; readonly projectId: string },
    input: string,
    message: string,
    request?: string,
    steer?: boolean,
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
  readonly get: (id: string) => Effect.Effect<SessionView, SessionNotFound>
  readonly read: (id: string, lines: number) => Effect.Effect<string, SessionNotFound | NoRuntime | RuntimeUnreachable>
  readonly seen: (id: string, finished: number) => Effect.Effect<void, SessionNotFound | RuntimeUnreachable>
  readonly list: (filter?: SessionFilter) => Effect.Effect<ReadonlyArray<SessionView>>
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
  const { worktreeOf } = yield* Launcher.Service
  const { send, permit, admit, interrupt, userPrompt, typeTaken } = yield* Delivery.Service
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
      const root = yield* oneRepository(session.projectId)

      if (root !== undefined) {
        const state = yield* gitState(worktree)

        return {
          ...session,
          worktree,
          repositoryRoot: state === undefined ? undefined : root,
          git: state ?? unreadableGit("git cannot read it"),
        } satisfies SessionView
      }

      const repos = yield* workspaceGit(worktree)

      if (repos) {
        const unsaved = repos.find((r) => !r.saved)

        const git: GitState = {
          branch: repos.map((r) => `${r.name}=${r.branch}`).join("\n"),
          pushed: repos.every((r) => r.pushed),
          saved: repos.every((r) => r.saved),
          why: unsaved ? `${unsaved.name}: ${unsaved.why}` : "",
        }

        const repositoryRoot = (yield* projectRoot(worktree)).root

        return { ...session, worktree, repositoryRoot, git } satisfies SessionView
      }

      const state = yield* gitState(worktree)

      if (state === undefined)
        return {
          ...session,
          worktree,
          repositoryRoot: undefined,
          git: unreadableGit("git cannot read it"),
        } satisfies SessionView
      const repositoryRoot = yield* mainCheckout(worktree).pipe(Effect.option, Effect.map(Option.getOrUndefined))

      return { ...session, worktree, repositoryRoot, git: state } satisfies SessionView
    }).pipe(
      Effect.catch((error) =>
        Effect.succeed({
          ...session,
          worktree,
          repositoryRoot: undefined,
          git: unreadableGit(messageOf(error)),
        } satisfies SessionView),
      ),
    )

  const view = Effect.fn("Session.view")(
    (session: SessionRow) => worktreeOf(session).pipe(Effect.flatMap((worktree) => readGit(session, worktree))),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.provideService(Git.Service, git),
  )

  const unlocated = (session: SessionRow): SessionView => ({
    ...session,
    worktree: "",
    repositoryRoot: undefined,
    git: undefined,
  })

  const get = Effect.fn("Session.get")((id: string) => requireSession(sessionStore, id).pipe(Effect.flatMap(view)))

  const list = Effect.fn("Session.list")((filter: SessionFilter = {}) =>
    sessionStore
      .listSessions(filter)
      .pipe(
        Effect.flatMap((rows) =>
          Effect.forEach(
            rows,
            (row) => view(row).pipe(Effect.catchTag("SessionNotFound", () => Effect.succeed(unlocated(row)))),
            { concurrency: LIST_CONCURRENCY },
          ),
        ),
      ),
  )

  return Service.of({
    run,
    handoff,
    send,
    permit,
    admit,
    interrupt,
    read,
    seen,
    archive,
    stop,
    get,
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
