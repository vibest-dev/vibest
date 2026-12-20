import { Attention } from "@vibest/schema/attention"
import { type Actor } from "@vibest/schema/event"
import type { PageRequest } from "@vibest/schema/page"
import { Session, SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Schema } from "effect"
import { SecureRandom } from "effect/crypto"

import { Bus } from "../bus.ts"
import { Database } from "../database/database.ts"
import { pinnedOwner } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { endUnanswered } from "../inbox/sql.ts"
import { issueSql } from "../issue/sql.ts"
import { unarchive } from "../project/sql.ts"
import { Projectors } from "../reactor.ts"
import { attentionSql, openAttention, resolveOpenAttention } from "./sql.ts"

export * as AttentionStore from "./store.ts"

const invalid = (message: string) => new Attention.InvalidAttention({ message })

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const random = yield* SecureRandom.SecureRandom
  const local = yield* pinnedOwner(sql)
  const { publish, transaction: tx } = yield* Bus.Service
  const issues = issueSql(sql)
  const items = attentionSql(sql)

  const issueOf = (projectId: string, ref: string | undefined) =>
    ref === undefined
      ? Effect.succeed(undefined)
      : issues.resolve(projectId, ref).pipe(
          Effect.map((issue) => issue.issueId),
          Effect.mapError((e) => invalid(e.message)),
        )

  const open = Effect.fn("AttentionStore.open")(
    (projectId: string, sessionId: string | undefined, input: Attention.OpenInput, actor: Actor) =>
      tx(
        Effect.gen(function* () {
          const summary = input.summary.trim()

          if (summary === "") return yield* invalid("an attention item needs a summary")
          const issueId = yield* issueOf(projectId, input.issueId)
          yield* unarchive(sql, publish, projectId)

          const id = yield* openAttention(sql, publish, random, {
            projectId,
            sessionId,
            issueId,
            summary,
            ui: input.ui,
            actor,
          })

          return yield* items.byId(id)
        }),
      ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e))),
  )

  const resolve = Effect.fn("AttentionStore.resolve")(function* (
    projectId: string,
    input: Attention.ResolveInput,
    actor: Actor,
  ) {
    if ((input.all === true) === (input.attentionId !== undefined))
      return yield* invalid("name one attention id, or pass --all")
    const ref = input.attentionId

    return yield* tx(
      Effect.gen(function* () {
        if (ref === undefined) {
          const ended = yield* endUnanswered(sql, publish, sql`project_id = ${projectId}`, "dismissed", actor)

          return yield* Effect.forEach(ended, (item) => items.byId(item.id))
        }

        const item = yield* items.resolve(projectId, ref)

        const own = actor.type === "session" && actor.environmentId === local && actor.sessionId === item.sessionId
        const where = sql`id = ${item.attentionId}`

        if (input.message !== undefined) yield* resolveOpenAttention(sql, publish, where, "replied", actor)
        else if (own) yield* resolveOpenAttention(sql, publish, where, "withdrawn", actor)
        else yield* endUnanswered(sql, publish, where, "dismissed", actor)

        return [yield* items.byId(item.attentionId)]
      }),
    ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)))
  })

  const answerable = Effect.fn("AttentionStore.answerable")(function* (
    projectId: string,
    input: Attention.ResolveInput,
  ) {
    if (input.attentionId === undefined || input.all === true)
      return yield* invalid("a message answers one item; name its attention id, without --all")
    const item = yield* items.resolve(projectId, input.attentionId)

    if (item.resolvedAt !== null) return yield* invalid(`${item.attentionId} is already resolved`)

    if (item.sessionId === null) return yield* invalid(`${item.attentionId} names no session to answer`)

    if (!Schema.is(Session.Id)(item.sessionId))
      return yield* new SessionNotFound({ sessionId: item.sessionId, message: `no session ${item.sessionId}` })

    return { ...item, sessionId: item.sessionId }
  })

  const replied = Effect.fn("AttentionStore.replied")((sessionId: string) =>
    tx(resolveOpenAttention(sql, publish, sql`session_id = ${sessionId}`, "replied", { type: "user" })).pipe(
      Effect.orDie,
    ),
  )

  return {
    open,
    resolve,
    answerable,
    replied,
    list: Effect.fn("AttentionStore.list")((projectId: string | undefined, all: boolean, page?: PageRequest) =>
      items.list(projectId, all, page),
    ),
    get: Effect.fn("AttentionStore.get")((projectId: string, ref: string) => items.resolve(projectId, ref)),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/AttentionStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node, PlatformNode.secureRandom],
})
