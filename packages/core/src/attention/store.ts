import { Attention } from "@vibest/schema/attention"
import { type Sender } from "@vibest/schema/event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import { Projectors } from "../reactor.ts"
import { taskSql } from "../task/sql.ts"
import { attentionSql, openAttention, resolveOpenAttention } from "./sql.ts"

export * as AttentionStore from "./store.ts"

const invalid = (message: string) => new Attention.InvalidAttention({ message })

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const { publish, transaction: tx } = yield* Bus.Service
  const tasks = taskSql(sql)
  const items = attentionSql(sql)

  const taskOf = (projectId: string, ref: string | undefined) =>
    ref === undefined
      ? Effect.succeed(undefined)
      : tasks.resolve(ref, projectId).pipe(
          Effect.map((task) => task.id),
          Effect.mapError((e) => invalid(e.message)),
        )

  const open = Effect.fn("AttentionStore.open")(
    (projectId: string, sessionId: string | undefined, input: Attention.OpenInput, actor: Sender) =>
      tx(
        Effect.gen(function* () {
          const summary = input.summary.trim()

          if (summary === "") return yield* invalid("an attention item needs a summary")
          const taskId = yield* taskOf(projectId, input.task)
          const id = yield* openAttention(sql, publish, { projectId, sessionId, taskId, summary, actor })

          return yield* items.byId(id)
        }),
      ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e))),
  )

  const resolveWhere = (projectId: string, ref: string | undefined, reason: Attention.ResolveReason, actor: Sender) =>
    tx(
      Effect.gen(function* () {
        if (ref === undefined) {
          const ids = yield* resolveOpenAttention(sql, publish, sql`project_id = ${projectId}`, reason, actor)

          return yield* Effect.forEach(ids, items.byId)
        }

        const item = yield* items.resolve(projectId, ref)
        yield* resolveOpenAttention(sql, publish, sql`id = ${item.id}`, reason, actor)

        return [yield* items.byId(item.id)]
      }),
    ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)))

  const resolve = Effect.fn("AttentionStore.resolve")(function* (
    projectId: string,
    input: Attention.ResolveInput,
    actor: Sender,
  ) {
    if ((input.all === true) === (input.id !== undefined)) return yield* invalid("name one attention id, or pass --all")

    return yield* resolveWhere(projectId, input.id, actor.type === "agent" ? "withdrawn" : "dismissed", actor)
  })

  return {
    open,
    resolve,
    replied: Effect.fn("AttentionStore.replied")((projectId: string, id: string) =>
      resolveWhere(projectId, id, "replied", { type: "user" }).pipe(Effect.map((resolved) => resolved[0]!)),
    ),
    list: Effect.fn("AttentionStore.list")((projectId: string, all: boolean) => items.list(projectId, all)),
    get: Effect.fn("AttentionStore.get")((projectId: string, ref: string) => items.resolve(projectId, ref)),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/AttentionStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node],
})
