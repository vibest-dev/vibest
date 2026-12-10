import { type BusEvent } from "@vibest/core/bus"
import { archived, terminalOf } from "@vibest/core/database/rows"
import { Harness, harnessGet } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { Project } from "@vibest/core/project"
import { projectActivity } from "@vibest/core/project/activity"
import { ProjectStore } from "@vibest/core/project/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { type ProjectRepository, type ProjectRow, type WatchEvent } from "@vibest/protocol/schemas"
import { type Paged, type PageRequest, pageOf } from "@vibest/schema/page"
import { canonicalTarget, type TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Predicate } from "effect"

import { ListScope } from "./machine/remote.ts"

export const watchEvent = (event: WatchEvent): WatchEvent => event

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
  readonly projects: Project.Interface
  readonly sessions: Session.Interface
  readonly harness: Harness.Interface
  readonly harnesses: Harnesses.Interface
}) => {
  const { projectStore, sessionStore, projects, sessions, harness, harnesses } = deps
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

  const onIssue = (projectId: string, ids: ReadonlyArray<string>, page?: PageRequest) =>
    sessions.list({ projectId, stopped: true, ids, ...(page !== undefined && { page }) })

  const filterOf = (scope: ListScope) =>
    Predicate.isTagged(scope, "Remote")
      ? { remote: scope }
      : Predicate.isTagged(scope, "Project")
        ? { projectId: scope.id }
        : {}

  const listed = (scope: ListScope, stopped: boolean, unarchived = false, page?: PageRequest) =>
    sessions.list({ ...filterOf(scope), stopped, unarchived, ...(page !== undefined && { page }) })

  const statuses = (scope: ListScope, unarchived: boolean) =>
    sessions.statuses({ ...filterOf(scope), stopped: false, unarchived })

  const projectStatuses = (id: string) =>
    Effect.map(sessions.statuses({ projectId: id, stopped: false }), (rows) => rows.map((row) => row.status))

  const projectRow = (row: Omit<ProjectRow, "status" | "repositories">, refresh: boolean) =>
    Effect.gen(function* () {
      const status = projectActivity(yield* projectStatuses(row.projectId))
      const repositories = yield* resolveRepositories(row.projectId, row.directory, refresh)

      return { ...row, status, repositories } satisfies ProjectRow
    })

  const snapshotProjects = Effect.flatMap(projectStore.watchProjects(), (rows) =>
    Effect.forEach(rows, (row) => projectRow(row, true), { concurrency: 8 }),
  )

  const watchSession = (id: string, info: boolean) =>
    Effect.gen(function* () {
      const identity = yield* sessionStore.sessionIdentity(id)

      if (identity === undefined) return []
      const removed = watchEvent({ type: "session.removed", sessionId: id, projectId: identity.projectId })
      const row = yield* sessionStore.getSession(id)

      if (row === undefined || archived(row)) return [removed]

      const status = watchEvent({ type: "session.status", status: yield* sessions.status(id) })

      if (!info) return [status]
      const [session] = yield* sessions.list({ ids: [id], stopped: true })

      return session === undefined ? [status] : [watchEvent({ type: "session.updated", session }), status]
    }).pipe(Effect.catchTag("SessionNotFound", () => Effect.succeed([])))

  const watchProject = (id: string) =>
    Effect.gen(function* () {
      const [row] = yield* projectStore.watchProjects(id)

      if (row === undefined) return [watchEvent({ type: "project.removed", projectId: id })]

      return [watchEvent({ type: "project.updated", project: yield* projectRow(row, false) })]
    })

  const watchHarness = (id: string) =>
    harnessGet(id).pipe(
      Effect.provideService(Harness.Service, harness),
      Effect.provideService(Harnesses.Service, harnesses),
      Effect.map((info) => [watchEvent({ type: "harness.updated", harness: info })]),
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
      const statusIds = new Set<string>()
      const harnessIds = new Set<string>()

      for (const event of events) {
        if (event.type === "session.changed") sessionIds.add(event.data.sessionId)
        else if (event.type === "harness.changed") harnessIds.add(event.data.harness)
        else if (event.type === "project.changed") {
          repositoryCache.delete(event.data.projectId)
          projectIds.add(event.data.projectId)
        } else if (event.type === "terminal.exited")
          for (const id of yield* sessionsAt(event.data.runtime, event.data.terminal)) sessionIds.add(id)
        else if (event.type === "terminal.state" || event.type === "terminal.seen")
          for (const id of yield* sessionsAt(event.data.runtime, event.data.terminal)) statusIds.add(id)
        else if (event.type === "runtime.reset")
          for (const info of yield* listed(ListScope.All(), false))
            if (info.runtime === event.data.runtime) sessionIds.add(info.sessionId)
      }

      for (const id of sessionIds) statusIds.delete(id)

      for (const id of [...sessionIds, ...statusIds]) {
        const identity = yield* sessionStore.sessionIdentity(id)

        if (identity !== undefined) projectIds.add(identity.projectId)
      }

      return [
        ...(yield* Effect.forEach(sessionIds, (id) => watchSession(id, true))).flat(),
        ...(yield* Effect.forEach(statusIds, (id) => watchSession(id, false))).flat(),
        ...(yield* Effect.forEach(projectIds, watchProject)).flat(),
        ...(yield* Effect.forEach(harnessIds, watchHarness)).flat(),
      ]
    })

  return { listed, onIssue, statuses, snapshotProjects, watchDeltas }
}

export type Interface = ReturnType<typeof sessionListing>

export class Service extends Context.Service<Service, Interface>()("vibest/Listing") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    return sessionListing({
      projectStore: yield* ProjectStore.Service,
      sessionStore: yield* SessionStore.Service,
      projects: yield* Project.Service,
      sessions: yield* Session.Service,
      harness: yield* Harness.Service,
      harnesses: yield* Harnesses.Service,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [ProjectStore.node, SessionStore.node, Project.node, Session.node, Harness.node, Harnesses.node],
})
