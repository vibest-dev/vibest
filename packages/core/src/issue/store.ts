import { type Actor } from "@vibest/schema/event"
import { Issue } from "@vibest/schema/issue"
import type { PageRequest } from "@vibest/schema/page"
import { ProjectEvent } from "@vibest/schema/project-event"
import type { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer } from "effect"

import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { endUnanswered } from "../inbox/sql.ts"
import { unarchive } from "../project/sql.ts"
import { Projectors } from "../reactor.ts"
import { SessionStore } from "../session/store.ts"
import { contains, issueSql } from "./sql.ts"

export * as IssueStore from "./store.ts"

const unique = <A>(values: ReadonlyArray<A>) => [...new Set(values)]

const same = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((v, i) => v === b[i])

const invalid = (message: string) => new Issue.InvalidIssue({ message })

const titleOf = (title: string) => {
  const trimmed = title.trim()

  return trimmed === "" ? Effect.fail(invalid("an issue needs a title")) : Effect.succeed(trimmed)
}

const artifactsOf = (refs: ReadonlyArray<string>) => {
  const bad = refs.find((ref) => !Issue.isArtifactRef(ref))

  return bad === undefined
    ? Effect.succeed(unique(refs))
    : Effect.fail(invalid(`${bad}: an artifact is artifacts/<path> in the project folder or an http(s) URL`))
}

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const { publish, transaction: tx } = yield* Bus.Service
  const sessionStore = yield* SessionStore.Service
  const issues = issueSql(sql)
  const nextId = yield* identifierSequence("ascending")

  const sessionsOf = (projectId: string, refs: readonly Session.Ref[]) =>
    Effect.gen(function* () {
      const members: Session.Ref[] = []

      for (const ref of refs) {
        if (contains(members, ref)) continue

        if (
          ref.environmentId === sessionStore.environmentId &&
          (yield* sessionStore.sessionIdentity(ref.sessionId))?.projectId !== projectId
        )
          return yield* invalid(`${ref.sessionId} is not a session of this project`)
        members.push(ref)
      }

      return members
    })

  const merged = <E, R>(
    current: ReadonlyArray<string>,
    add: ReadonlyArray<string> | undefined,
    remove: ReadonlyArray<string> | undefined,
    check: (refs: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, E, R>,
  ) =>
    Effect.gen(function* () {
      const added = yield* check(add ?? [])
      const removed = new Set(yield* check(remove ?? []))

      return unique([...current, ...added]).filter((value) => !removed.has(value))
    })

  const create = Effect.fn("IssueStore.create")((projectId: string, input: Issue.CreateInput, actor: Actor) =>
    tx(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis
        const issueId = Issue.ID.make(`iss_${yield* nextId(at)}`)
        yield* unarchive(sql, publish, projectId)
        yield* publish(
          ProjectEvent.IssueCreated,
          {
            projectId,
            issueId,
            number: yield* issues.nextNumber(projectId),
            title: yield* titleOf(input.title),
            status: input.status ?? "todo",
            sessions: yield* sessionsOf(projectId, input.sessions ?? []),
            artifacts: yield* artifactsOf(input.artifacts ?? []),
            actor,
          },
          { at },
        )

        return yield* issues.byId(issueId)
      }),
    ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e))),
  )

  const update = Effect.fn("IssueStore.update")(
    (projectId: string, ref: string, input: Issue.UpdateInput, actor: Actor) =>
      tx(
        Effect.gen(function* () {
          const current = yield* issues.resolve(projectId, ref)
          const title = input.title === undefined ? current.title : yield* titleOf(input.title)
          const status = input.status ?? current.status

          const removeSessions = (yield* sessionsOf(projectId, input.removeSessions ?? [])).filter((ref) =>
            contains(current.sessions, ref),
          )

          const addSessions = (yield* sessionsOf(projectId, input.addSessions ?? [])).filter(
            (ref) => !contains(current.sessions, ref) && !contains(input.removeSessions ?? [], ref),
          )

          const artifacts = yield* merged(current.artifacts, input.addArtifacts, input.removeArtifacts, artifactsOf)

          const changes = {
            ...(title !== current.title && { title }),
            ...(status !== current.status && { status }),
            ...(addSessions.length > 0 && { addSessions }),
            ...(removeSessions.length > 0 && { removeSessions }),
            ...(!same(artifacts, current.artifacts) && { artifacts }),
          }

          if (Object.keys(changes).length === 0) return current
          yield* publish(ProjectEvent.IssueUpdated, { projectId, issueId: current.issueId, ...changes, actor })

          if (changes.status !== undefined && Issue.CLOSED.has(changes.status))
            yield* endUnanswered(sql, publish, sql`issue_id = ${current.issueId}`, "issue_closed", actor)

          return yield* issues.byId(current.issueId)
        }),
      ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e))),
  )

  return {
    create,
    update,
    get: Effect.fn("IssueStore.get")((projectId: string, ref: string) => issues.resolve(projectId, ref)),
    anywhere: Effect.fn("IssueStore.anywhere")(function* (ref: string) {
      if (Issue.isNumberRef(ref))
        return yield* new Issue.InvalidIssue({
          message: `${ref} is a number in a project; outside a project name the issue by its id (iss_…)`,
        })

      return yield* issues.resolve(undefined, ref)
    }),
    refsOf: Effect.fn("IssueStore.refsOf")((sessionIds: ReadonlyArray<string>) =>
      Effect.map(issues.numbersOf(sessionIds), (rows) => {
        const refs = new Map<string, Array<string>>()

        for (const row of rows) refs.set(row.session, [...(refs.get(row.session) ?? []), `I-${row.number}`])

        return refs
      }),
    ),
    list: Effect.fn("IssueStore.list")((projectId: string | undefined, status?: Issue.Status, page?: PageRequest) =>
      issues.list(projectId, status, page),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/IssueStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node, PlatformNode.secureRandom, SessionStore.node],
})
