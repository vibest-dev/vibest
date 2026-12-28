import { AttentionStore } from "@vibest/core/attention/store"
import { AutomationStore } from "@vibest/core/automation"
import { type BusEvent } from "@vibest/core/bus"
import { archived, BOT_RUNTIME } from "@vibest/core/database/rows"
import { ListScope } from "@vibest/core/environment/remote"
import { Harness, harnessGet } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { IssueStore } from "@vibest/core/issue/store"
import { Project } from "@vibest/core/project"
import { projectInfos } from "@vibest/core/project/info"
import { ProjectStore } from "@vibest/core/project/store"
import { Session } from "@vibest/core/session"
import { type SessionSelection, SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import { Automation } from "@vibest/schema/automation"
import { EventStream } from "@vibest/schema/event-stream"
import { ProjectId } from "@vibest/schema/id"
import { pageOf, sessionTie, type PageRequest, type Paged } from "@vibest/schema/page"
import type { Session as SessionSchema } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Predicate } from "effect"

export const change = (event: EventStream.Change): EventStream.Change => event

export interface SlowRead {
  readonly types: ReadonlyArray<EventStream.ViewType>
  readonly read: Effect.Effect<ReadonlyArray<EventStream.Change>>
}

type Created = { readonly createdAt: number; readonly sessionId: string; readonly environmentId: string }

const byCreation = (a: Created, b: Created) =>
  a.createdAt - b.createdAt ||
  (a.sessionId < b.sessionId
    ? -1
    : a.sessionId > b.sessionId
      ? 1
      : a.environmentId < b.environmentId
        ? -1
        : a.environmentId > b.environmentId
          ? 1
          : 0)

export const afterAnchor = <A extends Created>(rows: ReadonlyArray<A>, after: PageRequest["after"]) => {
  const tie = sessionTie(after)

  if (tie === undefined) return rows
  const bound = { createdAt: tie[0], sessionId: tie[1], environmentId: tie[2] }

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
  const page = pageOf(kept, limit, (row) => [row.createdAt, row.sessionId, row.environmentId])
  const last = page.data.at(-1)

  return page.next !== undefined || bound === undefined || last === undefined
    ? page
    : { data: page.data, next: [last.createdAt, last.sessionId, last.environmentId] }
}

const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const projects = yield* Project.Service
  const sessions = yield* Session.Service
  const harness = yield* Harness.Service
  const harnesses = yield* Harnesses.Service
  const issueStore = yield* IssueStore.Service
  const attentionStore = yield* AttentionStore.Service
  const automationStore = yield* AutomationStore.Service
  const infos = projectInfos(projects, projectStore)

  const filterOf = (scope: ListScope) =>
    Predicate.isTagged(scope, "Remote")
      ? { remote: scope }
      : Predicate.isTagged(scope, "Project")
        ? { projectId: scope.id }
        : {}

  const onIssue = (scope: ListScope, projectId: string, refs: readonly SessionSchema.Ref[]) =>
    sessions.list({
      ...filterOf(scope),
      projectId,
      stopped: true,
      ids: refs.flatMap((ref) => (ref.environmentId === sessionStore.environmentId ? [ref.sessionId] : [])),
    })

  const listed = (scope: ListScope, filter: SessionSelection = {}, page?: PageRequest) =>
    sessions.list({ ...filterOf(scope), ...filter, ...(page !== undefined && { page }) })

  const watchStatus = (id: SessionSchema.Id) =>
    Effect.map(sessions.lastStatus(id), (status) =>
      status === undefined ? [] : [change({ type: "session.status", data: { status } })],
    )

  const watchSession = (id: string) =>
    Effect.gen(function* () {
      const identity = yield* sessionStore.sessionIdentity(id)

      if (identity === undefined) return []

      const removed = change({
        type: "session.removed",
        data: { sessionId: identity.id, projectId: identity.projectId },
      })

      const row = yield* sessionStore.getSession(identity.id)

      if (row === undefined || archived(row)) return [removed]

      const [session] = yield* sessions.list({ ids: [identity.id], stopped: true })

      return session === undefined
        ? []
        : [change({ type: "session.updated", data: { session } }), ...(yield* watchStatus(identity.id))]
    })

  const readGit = (id: SessionSchema.Id) =>
    sessions.status(id).pipe(
      Effect.catchTag("SessionNotFound", () => Effect.void),
      Effect.provideService(Git.InBackground, true),
      Effect.as([]),
    )

  const watchProject = (id: ProjectId) =>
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

  const watchAttention = ({ projectId, attentionId }: { readonly projectId: string; readonly attentionId: string }) =>
    attentionStore.get(projectId, attentionId).pipe(
      Effect.map((attention) => [change({ type: "attention.updated", data: { attention } })]),
      Effect.catchTags({ AttentionNotFound: () => Effect.succeed([]), AmbiguousAttention: () => Effect.succeed([]) }),
    )

  const watchAutomation = ({
    automationId,
    projectId,
  }: {
    readonly automationId: string
    readonly projectId: string
  }) =>
    automationStore.get(automationId).pipe(
      Effect.map((automation) => [change({ type: "automation.updated", data: { automation } })]),
      Effect.catchTag("AutomationNotFound", () =>
        Effect.succeed([
          change({ type: "automation.removed", data: { automationId: Automation.ID.make(automationId), projectId } }),
        ]),
      ),
    )

  const watchDeltas = (events: ReadonlyArray<BusEvent>) =>
    Effect.gen(function* () {
      const projectIds = new Set<ProjectId>()
      const sessionIds = new Set<string>()
      const gitIds = new Set<SessionSchema.Id>()
      const reportedIds = new Set<SessionSchema.Id>()
      const harnessIds = new Set<string>()
      const issues = new Map<string, { readonly projectId: string; readonly issueId: string }>()
      const attention = new Map<string, { readonly projectId: string; readonly attentionId: string }>()
      const automations = new Map<string, { readonly automationId: string; readonly projectId: string }>()
      const passed: Array<EventStream.Change> = []

      for (const event of events) {
        if (event.type === "project.issue.created" || event.type === "project.issue.updated")
          issues.set(event.data.issueId, event.data)
        else if (
          event.type === "project.attention.opened" ||
          event.type === "project.attention.updated" ||
          event.type === "project.attention.resolved"
        )
          attention.set(event.data.attentionId, event.data)
        else if (event.type === "automation.changed") automations.set(event.data.automationId, event.data)
        else if (event.type === "session.changed") sessionIds.add(event.data.sessionId)
        else if (event.type === "session.git.changed") gitIds.add(event.data.sessionId)
        else if (event.type === "session.reported") reportedIds.add(event.data.sessionId)
        else if (event.type === "harness.changed") harnessIds.add(event.data.harness)
        else if (event.type === "project.changed") projectIds.add(ProjectId.make(event.data.projectId))
        else if (EventStream.isConversation(event)) {
          if (event.type.startsWith("permission.") || event.type.startsWith("form."))
            sessionIds.add(event.data.sessionId)
          passed.push(event)
        } else if (event.type === "runtime.changed" && event.data.runtime !== BOT_RUNTIME) {
          const { environmentId: _, ...status } = event.data
          passed.push(change({ type: "runtime.status", data: status }))

          if (status.status === "online")
            for (const info of yield* listed(ListScope.All()))
              if (info.runtime === status.runtime) sessionIds.add(info.sessionId)
        }
      }

      const changed = (yield* Effect.forEach(sessionIds, watchSession)).flat()

      const rows = [
        ...changed,
        ...(yield* Effect.forEach(gitIds, watchStatus)).flat(),
        ...(yield* Effect.forEach(issues.values(), watchIssue)).flat(),
        ...(yield* Effect.forEach(attention.values(), watchAttention)).flat(),
        ...(yield* Effect.forEach(automations.values(), watchAutomation)).flat(),
        ...passed,
      ]

      const slow = new Map<string, SlowRead>()

      const askGit = (id: SessionSchema.Id) => slow.set(id, { types: ["session.status"], read: readGit(id) })

      for (const row of changed)
        if (row.type === "session.status" && row.data.status.git?.type === "unknown") askGit(row.data.status.sessionId)

      for (const id of reportedIds) askGit(id)

      for (const id of projectIds)
        slow.set(id, { types: ["project.updated", "project.removed"], read: watchProject(id) })

      for (const id of harnessIds) slow.set(id, { types: ["harness.updated"], read: watchHarness(id) })

      return { rows, slow }
    })

  const statuses = (scope: ListScope) => sessions.statuses(filterOf(scope))

  return { listed, onIssue, statuses, watchDeltas }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Listing") {}

export const layer = Layer.effect(Service, make)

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
    AttentionStore.node,
    AutomationStore.node,
  ],
})
