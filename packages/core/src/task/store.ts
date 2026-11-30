import { type Sender } from "@vibest/schema/event"
import { Identifier } from "@vibest/schema/identifier"
import { ProjectEvent } from "@vibest/schema/project-event"
import { Task } from "@vibest/schema/task"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer } from "effect"

import { resolveTaskAttention } from "../attention/sql.ts"
import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import { Projectors } from "../reactor.ts"
import { SessionStore } from "../session/store.ts"
import { taskSql } from "./sql.ts"

export * as TaskStore from "./store.ts"

const unique = <A>(values: ReadonlyArray<A>) => [...new Set(values)]

const same = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((v, i) => v === b[i])

const invalid = (message: string) => new Task.InvalidTask({ message })

const titleOf = (title: string) => {
  const trimmed = title.trim()

  return trimmed === "" ? Effect.fail(invalid("a task needs a title")) : Effect.succeed(trimmed)
}

const artifactsOf = (refs: ReadonlyArray<string>) => {
  const bad = refs.find((ref) => !Task.isArtifactRef(ref))

  return bad === undefined
    ? Effect.succeed(unique(refs))
    : Effect.fail(invalid(`${bad}: an artifact is artifacts/<path> in the project folder or an http(s) URL`))
}

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const { publish, transaction: tx } = yield* Bus.Service
  const sessionStore = yield* SessionStore.Service
  const tasks = taskSql(sql)
  const ids = Identifier.make()

  const sessionOf = (projectId: string, ref: string) =>
    Effect.gen(function* () {
      const id = yield* sessionStore.resolveSession(ref).pipe(
        Effect.catchTags({
          NoSuchSession: (e) => Effect.fail(invalid(e.message)),
          AmbiguousSession: (e) => Effect.fail(invalid(e.message)),
        }),
      )

      if ((yield* sessionStore.sessionIdentity(id))?.projectId !== projectId)
        return yield* invalid(`${id} belongs to another project`)

      return id
    })

  const sessionsOf = (projectId: string, refs: ReadonlyArray<string>) =>
    Effect.forEach(unique(refs), (ref) => sessionOf(projectId, ref)).pipe(Effect.map(unique))

  const merged = <E, R>(
    current: ReadonlyArray<string>,
    replace: ReadonlyArray<string> | undefined,
    add: ReadonlyArray<string> | undefined,
    remove: ReadonlyArray<string> | undefined,
    check: (refs: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, E, R>,
  ) =>
    Effect.gen(function* () {
      const base = replace === undefined ? current : yield* check(replace)
      const added = yield* check(add ?? [])
      const removed = new Set(yield* check(remove ?? []))

      return unique([...base, ...added]).filter((value) => !removed.has(value))
    })

  const create = Effect.fn("TaskStore.create")((projectId: string, input: Task.CreateInput, actor: Sender) =>
    tx(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis
        const taskId = Task.ID.make(`tsk_${ids.ascending(at)}`)
        yield* publish(
          ProjectEvent.TaskCreated,
          {
            projectId,
            taskId,
            number: yield* tasks.nextNumber(projectId),
            title: yield* titleOf(input.title),
            status: input.status ?? "todo",
            sessions: yield* sessionsOf(projectId, input.sessions ?? []),
            artifacts: yield* artifactsOf(input.artifacts ?? []),
            actor,
          },
          { at },
        )

        return yield* tasks.byId(taskId)
      }),
    ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e))),
  )

  const update = Effect.fn("TaskStore.update")(
    (projectId: string, ref: string, input: Task.UpdateInput, actor: Sender) =>
      tx(
        Effect.gen(function* () {
          const current = yield* tasks.resolve(ref, projectId)
          const title = input.title === undefined ? current.title : yield* titleOf(input.title)
          const status = input.status ?? current.status
          const check = (refs: ReadonlyArray<string>) => sessionsOf(projectId, refs)

          const sessions = yield* merged(
            current.sessions,
            input.sessions,
            input.addSessions,
            input.removeSessions,
            check,
          )

          const artifacts = yield* merged(
            current.artifacts,
            input.artifacts,
            input.addArtifacts,
            input.removeArtifacts,
            artifactsOf,
          )

          const changes = {
            ...(title !== current.title && { title }),
            ...(status !== current.status && { status }),
            ...(!same(sessions, current.sessions) && { sessions }),
            ...(!same(artifacts, current.artifacts) && { artifacts }),
          }

          if (Object.keys(changes).length === 0) return current
          yield* publish(ProjectEvent.TaskUpdated, { projectId, taskId: current.id, ...changes, actor })

          if (changes.status !== undefined && Task.CLOSED.has(changes.status))
            yield* resolveTaskAttention(sql, publish, current.id, actor)

          return yield* tasks.byId(current.id)
        }),
      ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e))),
  )

  return {
    create,
    update,
    get: Effect.fn("TaskStore.get")((projectId: string, ref: string) => tasks.resolve(ref, projectId)),
    list: Effect.fn("TaskStore.list")((projectId: string, status?: Task.Status) => tasks.list(projectId, status)),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/TaskStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node, SessionStore.node],
})
