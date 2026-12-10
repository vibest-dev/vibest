import { type BusEvent } from "@vibest/core/bus"
import { archived, exitedAt, type SessionBrief, terminalOf } from "@vibest/core/database/rows"
import { Harness, harnessGet, harnessList } from "@vibest/core/harness"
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
import type { EventStream } from "@vibest/protocol/event-stream"
import {
  type ProjectRepository,
  type ProjectRow,
  type SessionExecution,
  type SessionInfo,
  type WatchSession,
} from "@vibest/protocol/schemas"
import { type Paged, type PageRequest, pageOf } from "@vibest/schema/page"
import { canonicalTarget, type Terminal, type TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Predicate } from "effect"

import { ListScope } from "./machine/remote.ts"

export const change = (event: EventStream.Change): EventStream.Change => event

const LS_TASK = 500

export const taskForLs = (task: string | null) =>
  task !== null && task.length > LS_TASK ? `${task.slice(0, LS_TASK - 1)}…` : task

const executionOf = (session: SessionView): SessionExecution | null => {
  if (session.openExecution !== null)
    return { executionId: session.openExecution.id, outcome: null, summary: "", endedAt: null }

  const last = session.lastExecution

  return last === null
    ? null
    : {
        executionId: last.id,
        outcome: last.outcome,
        summary: last.reply?.trim().split("\n")[0] ?? "",
        endedAt: last.endedAt,
      }
}

export const toInfo = (
  session: SessionView,
  brief: SessionBrief | undefined,
  waiting: boolean,
  issues: ReadonlyArray<string>,
): SessionInfo => ({
  sessionId: session.id,
  title: session.title,
  agent: session.agent,
  issues,
  harness: session.choice.harness,
  provider: session.choice.provider,
  model: session.choice.model,
  status: session.status,
  startedAt: session.process?.placedAt ?? null,
  exitedAt: exitedAt(session),
  exitReason: session.process?.endReason ?? null,
  waiting,
  archivedAt: session.endedAt,
  projectId: session.projectId,
  runtime: session.choice.runtime,
  terminal: terminalOf(session),
  worktree: session.worktree,
  repositoryRoot: session.repositoryRoot ?? null,
  git: session.git ?? null,
  ...(session.process?.routing && { routing: session.process.routing }),
  createdAt: session.createdAt,
  lastActiveAt: session.lastActiveAt,
  task: brief?.task ?? null,
  execution: executionOf(session),
})

type Created = { readonly createdAt: number; readonly sessionId: string }

const byCreation = (a: Created, b: Created) =>
  a.createdAt - b.createdAt || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0)

export const mergedPage = <A extends Created>(
  rows: ReadonlyArray<A>,
  ends: ReadonlyArray<Created>,
  limit: number,
): Paged<A> => {
  const sorted = [...rows].sort(byCreation)
  const bound = [...ends].sort(byCreation)[0]
  const kept = bound === undefined ? sorted : sorted.filter((row) => byCreation(row, bound) <= 0)
  const page = pageOf(kept, limit, (row) => [row.createdAt, row.sessionId])
  const last = page.data.at(-1)

  return page.next !== undefined || bound === undefined || last === undefined
    ? page
    : { data: page.data, next: [last.createdAt, last.sessionId] }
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

  const listedRows = (rows: ReadonlyArray<SessionView>) =>
    Effect.gen(function* () {
      const ids = rows.map((row) => row.id)
      const briefs = yield* sessionStore.sessionBriefs(ids)
      const waiting = new Set(yield* sessionStore.waitQueue())
      const issues = yield* issueStore.refsOf(ids)

      return rows.map((row) => {
        const brief = briefs.get(row.id)

        return {
          ...toInfo(row, brief, waiting.has(row.id), issues.get(row.id) ?? []),
          task: taskForLs(brief?.task ?? null),
        }
      })
    })

  const onIssue = (projectId: string, ids: ReadonlyArray<string>, page?: PageRequest) =>
    Effect.flatMap(sessions.list({ projectId, stopped: true, ids, ...(page !== undefined && { page }) }), (rows) =>
      listedRows(rows),
    )

  const listed = (scope: ListScope, stopped: boolean, unarchived = false, page?: PageRequest) =>
    Effect.gen(function* () {
      const waiting = yield* sessionStore.waitQueue()

      if (Predicate.isTagged(scope, "Remote"))
        return yield* listedRows(
          yield* sessions.list({ remote: scope, stopped, unarchived, waiting, ...(page !== undefined && { page }) }),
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
      const ids = infos.map((info) => info.sessionId)
      const parents = yield* sessionStore.sessionParents(ids)
      const edges = yield* sessionStore.sessionEdges(ids)
      const machineByRemote = new Map((yield* remoteStore.machines).map((row) => [row.machineId, row.name]))

      return yield* Effect.forEach(
        infos,
        (info) =>
          Effect.map(seenAt(info.terminal), (seen): WatchSession => ({
            ...info,
            status: unseenDone(info.status, seen),
            parentSessionId: parents.get(info.sessionId) ?? null,
            finishedTurns: seen?.finishedTurns ?? null,
            to: resolveEdgeRefs(edges.get(info.sessionId) ?? [], machineByRemote),
          })),
        { concurrency: "unbounded" },
      )
    })

  const snapshotProjects = (sessions: ReadonlyArray<WatchSession>) =>
    Effect.flatMap(projectStore.watchProjects(), (rows) =>
      Effect.forEach(
        rows,
        (row) =>
          Effect.map(resolveRepositories(row.projectId, row.directory, true), (repositories): ProjectRow => ({
            ...row,
            status: projectActivity(
              sessions.flatMap((s) => (s.projectId === row.projectId && s.exitedAt === null ? [s.status] : [])),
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
      const ended = change({ type: "session.removed", data: { sessionId: id, projectId: identity.projectId } })
      const row = yield* sessionStore.getSession(id)

      if (row === undefined || archived(row)) return [ended]

      const view = yield* sessions
        .get(id)
        .pipe(
          Effect.catchTag("SessionNotFound", () =>
            Effect.succeed({ ...row, worktree: "", repositoryRoot: undefined, git: undefined }),
          ),
        )

      const info = (yield* listedRows([view]))[0]

      if (info === undefined) return [ended]
      const [session] = yield* watched([info])

      return [change({ type: "session.updated", data: { session: session! } })]
    })

  const watchProject = (id: string) =>
    Effect.gen(function* () {
      const [row] = yield* projectStore.watchProjects(id)

      if (row === undefined) return [change({ type: "project.removed", data: { projectId: id } })]
      const activity = projectActivity(yield* projectStatuses(id))
      const repositories = yield* resolveRepositories(row.projectId, row.directory, false)

      return [change({ type: "project.updated", data: { project: { ...row, status: activity, repositories } } })]
    })

  const withHarnesses = <A, E>(effect: Effect.Effect<A, E, Harness.Service | Harnesses.Service>) =>
    effect.pipe(Effect.provideService(Harness.Service, harness), Effect.provideService(Harnesses.Service, harnesses))

  const harnessRows = withHarnesses(harnessList)

  const watchHarness = (id: string) =>
    withHarnesses(harnessGet(id)).pipe(
      Effect.map((info) => [change({ type: "harness.updated", data: { harness: info } })]),
      Effect.catchTag("HarnessNotFound", () => Effect.succeed([])),
    )

  const watchIssue = ({ projectId, issueId }: { readonly projectId: string; readonly issueId: string }) =>
    issueStore.get(projectId, issueId).pipe(
      Effect.map((issue) => [change({ type: "issue.updated", data: { issue } })]),
      Effect.catchTag("IssueNotFound", () => Effect.succeed([])),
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
      const issues = new Map<string, { readonly projectId: string; readonly issueId: string }>()

      for (const event of events) {
        if (event.type === "project.issue.created" || event.type === "project.issue.updated")
          issues.set(event.data.issueId, event.data)
        else if (event.type === "session.changed") sessionIds.add(event.data.sessionId)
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
          for (const info of yield* listed(ListScope.All(), false))
            if (info.runtime === event.data.runtime) sessionIds.add(info.sessionId)
      }

      for (const id of sessionIds) {
        const identity = yield* sessionStore.sessionIdentity(id)

        if (identity !== undefined) projectIds.add(identity.projectId)
      }

      return [
        ...(yield* Effect.forEach(sessionIds, watchSession)).flat(),
        ...(yield* Effect.forEach(projectIds, watchProject)).flat(),
        ...(yield* Effect.forEach(harnessIds, watchHarness)).flat(),
        ...(yield* Effect.forEach(issues.values(), watchIssue)).flat(),
      ]
    })

  return { listed, onIssue, watched, snapshotProjects, harnessRows, watchDeltas }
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
