import { type BusEvent } from "@vibest/core/bus"
import { archived, executionStateOf, exitedAt, type SessionBrief, terminalOf } from "@vibest/core/database/rows"
import { Harness, harnessGet } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { IssueStore } from "@vibest/core/issue/store"
import { Project } from "@vibest/core/project"
import { projectActivity, unseenDone } from "@vibest/core/project/activity"
import { ProjectStore } from "@vibest/core/project/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { type SessionView, Session } from "@vibest/core/session"
import { resolveEdgeRefs } from "@vibest/core/session/sql-edges"
import { SessionStore } from "@vibest/core/session/store"
import {
  type ProjectRepository,
  type ProjectRow,
  type SessionInfo,
  type SessionState,
  type WatchEvent,
  type WatchSession,
} from "@vibest/protocol/schemas"
import { type Paged, type PageRequest, pageOf } from "@vibest/schema/page"
import { canonicalTarget, type Terminal, type TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Data, Effect, Layer, Predicate } from "effect"

import { ListScope } from "./machine/remote.ts"

export const WatchEvents = Data.taggedEnum<WatchEvent>()

const LS_TASK = 500

export const taskForLs = (task: string | null) =>
  task !== null && task.length > LS_TASK ? `${task.slice(0, LS_TASK - 1)}…` : task

const stateOf = (session: SessionView, waiting: boolean): SessionState => {
  if (archived(session)) return "archived"

  if (waiting) return "waiting for a slot"

  if (session.process !== null && session.process.endedAt === null)
    return session.openExecution === null ? "idle" : "running"

  if (session.lastExecution?.outcome === "not_started") return "refused"

  return session.process?.endReason === "stopped" ? "stopped" : "idle"
}

export const toInfo = (
  session: SessionView,
  brief: SessionBrief | undefined,
  waiting: boolean,
  issues: ReadonlyArray<string>,
): SessionInfo => ({
  id: session.id,
  name: session.name,
  agent: session.agent,
  issues,
  state: stateOf(session, waiting),
  harness: session.choice.harness,
  provider: session.choice.provider,
  model: session.choice.model,
  status: session.status,
  startedAt: session.process?.placedAt ?? null,
  exitedAt: exitedAt(session),
  executionState: executionStateOf(session),
  projectId: session.projectId,
  runtime: session.choice.runtime,
  terminal: exitedAt(session) !== null ? null : terminalOf(session),
  worktree: session.worktree,
  repositoryRoot: session.repositoryRoot ?? null,
  git: session.git ?? null,
  ...(session.process?.routing && { routing: session.process.routing }),
  createdAt: session.createdAt,
  lastActive: session.lastActive,
  task: brief?.task ?? null,
  latest: brief?.latest ?? null,
  ...(session.choice.machine !== "" && { machine: session.choice.machine }),
})

type Created = { readonly createdAt: number; readonly id: string }

const byCreation = (a: Created, b: Created) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

export const mergedPage = <A extends Created>(
  rows: ReadonlyArray<A>,
  ends: ReadonlyArray<Created>,
  limit: number,
): Paged<A> => {
  const sorted = [...rows].sort(byCreation)
  const bound = [...ends].sort(byCreation)[0]
  const kept = bound === undefined ? sorted : sorted.filter((row) => byCreation(row, bound) <= 0)
  const page = pageOf(kept, limit, (row) => [row.createdAt, row.id])
  const last = page.data.at(-1)

  return page.next !== undefined || bound === undefined || last === undefined
    ? page
    : { data: page.data, next: [last.createdAt, last.id] }
}

export const shownBy = (sessions: ReadonlyArray<SessionInfo>) =>
  new Map(sessions.map((session) => [session.id, session]))

export const awayInfo = (owner: SessionInfo, mirror: SessionInfo | undefined, refused: boolean): SessionInfo =>
  mirror === undefined || mirror.machine !== owner.machine
    ? { ...owner, state: refused ? "refused" : "waiting for machine" }
    : {
        ...owner,
        state: mirror.state,
        status: mirror.status,
        executionState: mirror.executionState,
        startedAt: mirror.startedAt,
        exitedAt: mirror.exitedAt,
        terminal: mirror.terminal,
        worktree: mirror.worktree,
        repositoryRoot: mirror.repositoryRoot,
        git: mirror.git,
        ...(mirror.routing !== undefined && { routing: mirror.routing }),
        ...(mirror.view !== undefined && { view: mirror.view }),
      }

interface CachedRepositories {
  readonly directory: string | null
  readonly repositories: ReadonlyArray<ProjectRepository>
}

export const sessionListing = (deps: {
  readonly projectStore: ProjectStore.Interface
  readonly sessionStore: SessionStore.Interface
  readonly issueStore: IssueStore.Interface
  readonly remoteStore: RemoteStore.Interface
  readonly projects: Project.Interface
  readonly sessions: Session.Interface
  readonly runtimes: Runtimes.Interface
  readonly harness: Harness.Interface
  readonly harnesses: Harnesses.Interface
}) => {
  const { projectStore, sessionStore, issueStore, remoteStore, projects, sessions, runtimes, harness, harnesses } = deps
  const repositoryCache = new Map<string, CachedRepositories>()

  const resolveRepositories = (id: string, directory: string | null, refresh: boolean) =>
    Effect.gen(function* () {
      const hit = repositoryCache.get(id)

      if (!refresh && hit !== undefined && hit.directory === directory) return hit.repositories

      const recorded = yield* projectStore.projectRemote(id)
      const repositories = yield* projects.repositories(directory, recorded)
      repositoryCache.set(id, { directory, repositories })

      return repositories
    })

  const listedRows = (rows: ReadonlyArray<SessionView>, shown: ReadonlyMap<string, SessionInfo>) =>
    Effect.gen(function* () {
      const ids = rows.map((row) => row.id)
      const briefs = yield* sessionStore.sessionBriefs(ids)
      const waiting = new Set(yield* sessionStore.waitQueue())
      const issues = yield* issueStore.refsOf(ids)

      return yield* Effect.forEach(rows, (row) =>
        Effect.gen(function* () {
          const brief = briefs.get(row.id)

          const info = {
            ...toInfo(row, brief, waiting.has(row.id), issues.get(row.id) ?? []),
            task: taskForLs(brief?.task ?? null),
          }

          if (info.machine === undefined || info.state === "archived") return info

          const away = yield* sessionStore.away(row.id)
          const held = yield* remoteStore.heldTo(row.id)

          return { ...awayInfo(info, shown.get(row.id), away?.refused === true), ...(held > 0 && { held }) }
        }),
      )
    })

  const onIssue = (
    projectId: string,
    ids: ReadonlyArray<string>,
    shown: ReadonlyMap<string, SessionInfo>,
    page?: PageRequest,
  ) =>
    Effect.flatMap(sessions.list({ projectId, stopped: true, ids, ...(page !== undefined && { page }) }), (rows) =>
      listedRows(rows, shown),
    )

  const listed = (
    scope: ListScope,
    stopped: boolean,
    shown: ReadonlyMap<string, SessionInfo>,
    unarchived = false,
    page?: PageRequest,
  ) =>
    Effect.gen(function* () {
      const waiting = yield* sessionStore.waitQueue()

      if (Predicate.isTagged(scope, "Remote"))
        return yield* listedRows(
          yield* sessions.list({ remote: scope, stopped, unarchived, waiting, ...(page !== undefined && { page }) }),
          shown,
        )
      const projectId = Predicate.isTagged(scope, "Project") ? scope.id : undefined

      return yield* listedRows(
        yield* sessions.list({
          ...(projectId !== undefined && { projectId }),
          stopped,
          unarchived,
          waiting,
          ...(page !== undefined && { page }),
        }),
        shown,
      )
    })

  const seenAt = (terminal: Terminal | null) =>
    terminal === null
      ? Effect.succeed(undefined)
      : runtimes.route(terminal.runtime).pipe(
          Effect.flatMap((rt) => (rt.seen === undefined ? Effect.succeed(undefined) : rt.seen(terminal.target))),
          Effect.orElseSucceed(() => undefined),
        )

  const watched = (infos: ReadonlyArray<SessionInfo>) =>
    Effect.gen(function* () {
      const ids = infos.map((info) => info.id)
      const parents = yield* sessionStore.sessionParents(ids)
      const edges = yield* sessionStore.sessionEdges(ids)
      const machineByRemote = new Map((yield* remoteStore.machines).map((row) => [row.remoteId, row.name]))

      return yield* Effect.forEach(
        infos,
        (info) =>
          Effect.map(seenAt(info.terminal), (seen): WatchSession => ({
            ...info,
            status: unseenDone(info.status, seen),
            parentId: parents.get(info.id) ?? null,
            finished: seen?.finished ?? null,
            to: resolveEdgeRefs(edges.get(info.id) ?? [], machineByRemote),
          })),
        { concurrency: "unbounded" },
      )
    })

  const snapshotProjects = (sessions: ReadonlyArray<WatchSession>) =>
    Effect.flatMap(projectStore.watchProjects(), (rows) =>
      Effect.forEach(
        rows,
        (row) =>
          Effect.map(resolveRepositories(row.id, row.directory, true), (repositories): ProjectRow => ({
            ...row,
            activity: projectActivity(
              sessions.flatMap((s) => (s.projectId === row.id && s.exitedAt === null ? [s.status] : [])),
            ),
            repositories,
          })),
        { concurrency: 8 },
      ),
    )

  const projectStatuses = (id: string) =>
    Effect.gen(function* () {
      return yield* Effect.forEach(
        yield* sessionStore.listSessions({ projectId: id, stopped: false }),
        (s) => Effect.map(seenAt(terminalOf(s)), (seen) => unseenDone(s.status, seen)),
        { concurrency: "unbounded" },
      )
    })

  const watchSession = (id: string) =>
    Effect.gen(function* () {
      const identity = yield* sessionStore.sessionIdentity(id)

      if (identity === undefined) return []
      const ended = WatchEvents.SessionEnded({ id, projectId: identity.projectId })
      const row = yield* sessionStore.getSession(id)

      if (row === undefined || archived(row)) return [ended]

      const view = yield* sessions
        .get(id)
        .pipe(
          Effect.catchTag("NoSuchSession", () =>
            Effect.succeed({ ...row, worktree: "", repositoryRoot: undefined, git: undefined }),
          ),
        )

      const info = (yield* listedRows([view], new Map()))[0]

      if (info === undefined) return [ended]
      const [session] = yield* watched([info])

      return [WatchEvents.Session({ session: session! })]
    })

  const watchProject = (id: string) =>
    Effect.gen(function* () {
      const [row] = yield* projectStore.watchProjects(id)

      if (row === undefined) return [WatchEvents.ProjectRemoved({ id })]
      const activity = projectActivity(yield* projectStatuses(id))
      const repositories = yield* resolveRepositories(row.id, row.directory, false)

      return [WatchEvents.Project({ project: { ...row, activity, repositories } })]
    })

  const watchHarness = (id: string) =>
    harnessGet(id).pipe(
      Effect.provideService(Harness.Service, harness),
      Effect.provideService(Harnesses.Service, harnesses),
      Effect.map((info) => [WatchEvents.Harness({ harness: info })]),
      Effect.catchTag("HarnessNotFound", () => Effect.succeed([])),
    )

  const sessionsAt = (runtime: string, target: TerminalTarget) =>
    Effect.gen(function* () {
      const rows = yield* sessionStore.listSessions()
      const wanted = canonicalTarget(target)

      return rows
        .filter((row) => {
          const t = terminalOf(row)

          return t !== null && t.runtime === runtime && canonicalTarget(t.target) === wanted
        })
        .map((row) => row.id)
    })

  const watchDeltas = (events: ReadonlyArray<BusEvent>) =>
    Effect.gen(function* () {
      const projectIds = new Set<string>()
      const sessionIds = new Set<string>()
      const harnessIds = new Set<string>()

      for (const event of events) {
        if (event.type === "session.changed") sessionIds.add(event.data.sessionId)
        else if (event.type === "harness.changed") harnessIds.add(event.data.harness)
        else if (event.type === "project.changed") {
          repositoryCache.delete(event.data.projectId)
          projectIds.add(event.data.projectId)
        } else if (
          event.type === "terminal.state" ||
          event.type === "terminal.exited" ||
          event.type === "terminal.seen"
        )
          for (const id of yield* sessionsAt(event.data.runtime, event.data.terminal)) sessionIds.add(id)
        else if (event.type === "runtime.reset")
          for (const info of yield* listed(ListScope.All(), false, new Map()))
            if (info.runtime === event.data.runtime) sessionIds.add(info.id)
      }

      for (const id of sessionIds) {
        const identity = yield* sessionStore.sessionIdentity(id)

        if (identity !== undefined) projectIds.add(identity.projectId)
      }

      return [
        ...(yield* Effect.forEach(sessionIds, watchSession)).flat(),
        ...(yield* Effect.forEach(projectIds, watchProject)).flat(),
        ...(yield* Effect.forEach(harnessIds, watchHarness)).flat(),
      ]
    })

  return { listed, onIssue, watched, snapshotProjects, watchDeltas }
}

export type Interface = ReturnType<typeof sessionListing>

export class Service extends Context.Service<Service, Interface>()("vibest/Listing") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    return sessionListing({
      projectStore: yield* ProjectStore.Service,
      sessionStore: yield* SessionStore.Service,
      issueStore: yield* IssueStore.Service,
      remoteStore: yield* RemoteStore.Service,
      projects: yield* Project.Service,
      sessions: yield* Session.Service,
      runtimes: yield* Runtimes.Service,
      harness: yield* Harness.Service,
      harnesses: yield* Harnesses.Service,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    ProjectStore.node,
    SessionStore.node,
    IssueStore.node,
    RemoteStore.node,
    Project.node,
    Session.node,
    Runtimes.node,
    Harness.node,
    Harnesses.node,
  ],
})
