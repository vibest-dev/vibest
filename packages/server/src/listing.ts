import { type BusEvent } from "@vibest/core/bus"
import { archived, terminalOf } from "@vibest/core/database/rows"
import { Harness, harnessGet } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { IssueStore } from "@vibest/core/issue/store"
import { ListScope } from "@vibest/core/machine/remote"
import { Project } from "@vibest/core/project"
import { projectInfos } from "@vibest/core/project/info"
import { ProjectStore } from "@vibest/core/project/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import type { EventStream } from "@vibest/schema/event-stream"
import { parseAddress } from "@vibest/schema/id"
import { encodeCursor, pageOf, type PageRequest, type Paged } from "@vibest/schema/page"
import { canonicalTarget, type TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Option, Predicate, Schema } from "effect"

export const change = (event: EventStream.Change): EventStream.Change => event

type Created = { readonly createdAt: number; readonly sessionId: string }

const bareId = (sessionId: string) => parseAddress(sessionId).id

const CreatedTie = Schema.Tuple([Schema.Number, Schema.String])

const decodeTie = Schema.decodeUnknownOption(CreatedTie)

const tieOf = (after: PageRequest["after"]) =>
  after === undefined ? undefined : Option.getOrUndefined(decodeTie(after))

const byCreation = (a: Created, b: Created) => {
  const created = a.createdAt - b.createdAt

  if (created !== 0) return created
  const left = bareId(a.sessionId)
  const right = bareId(b.sessionId)

  return left < right ? -1 : left > right ? 1 : 0
}

export const sourcePage = (page: PageRequest): PageRequest => {
  const tie = tieOf(page.after)

  if (tie === undefined) return page
  const id = bareId(tie[1])

  return id === tie[1] ? page : { limit: page.limit, after: [tie[0], id] }
}

export const sourceCursor = (page: PageRequest) => {
  const source = sourcePage(page)

  return source.after === undefined ? undefined : encodeCursor(source.after)
}

export const afterAnchor = <A extends Created>(rows: ReadonlyArray<A>, after: PageRequest["after"]) => {
  const tie = tieOf(after)

  if (tie === undefined) return rows
  const bound = { createdAt: tie[0], sessionId: tie[1] }

  return rows.filter((row) => byCreation(row, bound) > 0)
}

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

export const sessionListing = (deps: {
  readonly projectStore: ProjectStore.Interface
  readonly sessionStore: SessionStore.Interface
  readonly projects: Project.Interface
  readonly sessions: Session.Interface
  readonly harness: Harness.Interface
  readonly harnesses: Harnesses.Interface
  readonly issueStore: IssueStore.Interface
}) => {
  const { projectStore, sessionStore, projects, sessions, harness, harnesses, issueStore } = deps
  const infos = projectInfos(projects, projectStore)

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

  const watchSession = (id: string, info: boolean) =>
    Effect.gen(function* () {
      const identity = yield* sessionStore.sessionIdentity(id)

      if (identity === undefined) return []
      const removed = change({ type: "session.removed", data: { sessionId: id, projectId: identity.projectId } })
      const row = yield* sessionStore.getSession(id)

      if (row === undefined || archived(row)) return [removed]

      const status = change({ type: "session.status", data: { status: yield* sessions.status(id) } })

      if (!info) return [status]
      const [session] = yield* sessions.list({ ids: [id], stopped: true })

      return session === undefined ? [status] : [change({ type: "session.updated", data: { session } }), status]
    }).pipe(Effect.catchTag("SessionNotFound", () => Effect.succeed([])))

  const watchProject = (id: string) =>
    Effect.gen(function* () {
      const [project] = yield* Effect.flatMap(projectStore.activeProjects(id), infos)

      if (project === undefined) return [change({ type: "project.removed", data: { projectId: id } })]

      return [change({ type: "project.updated", data: { project } })]
    })

  const withHarnesses = <A, E>(effect: Effect.Effect<A, E, Harness.Service | Harnesses.Service>) =>
    effect.pipe(Effect.provideService(Harness.Service, harness), Effect.provideService(Harnesses.Service, harnesses))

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
      const statusIds = new Set<string>()
      const harnessIds = new Set<string>()
      const issues = new Map<string, { readonly projectId: string; readonly issueId: string }>()

      for (const event of events) {
        if (event.type === "project.issue.created" || event.type === "project.issue.updated")
          issues.set(event.data.issueId, event.data)
        else if (event.type === "session.changed") sessionIds.add(event.data.sessionId)
        else if (event.type === "harness.changed") harnessIds.add(event.data.harness)
        else if (event.type === "project.changed") projectIds.add(event.data.projectId)
        else if (event.type === "terminal.exited")
          for (const id of yield* sessionsAt(event.data.runtime, event.data.terminal)) sessionIds.add(id)
        else if (event.type === "terminal.state" || event.type === "terminal.seen")
          for (const id of yield* sessionsAt(event.data.runtime, event.data.terminal)) statusIds.add(id)
        else if (event.type === "runtime.reset")
          for (const info of yield* listed(ListScope.All(), false))
            if (info.runtime === event.data.runtime) sessionIds.add(info.sessionId)
      }

      for (const id of sessionIds) statusIds.delete(id)

      return [
        ...(yield* Effect.forEach(sessionIds, (id) => watchSession(id, true))).flat(),
        ...(yield* Effect.forEach(statusIds, (id) => watchSession(id, false))).flat(),
        ...(yield* Effect.forEach(projectIds, watchProject)).flat(),
        ...(yield* Effect.forEach(harnessIds, watchHarness)).flat(),
        ...(yield* Effect.forEach(issues.values(), watchIssue)).flat(),
      ]
    })

  const statuses = (scope: ListScope) => sessions.statuses(filterOf(scope))

  return { listed, onIssue, statuses, watchDeltas }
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
      issueStore: yield* IssueStore.Service,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    ProjectStore.node,
    SessionStore.node,
    Project.node,
    Session.node,
    Harness.node,
    Harnesses.node,
    IssueStore.node,
  ],
})
