import { AttentionStore } from "@vibest/core/attention/store"
import { Session } from "@vibest/core/session"
import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import { Attention } from "@vibest/schema/attention"
import { pageOf, pageReply, pageRequest } from "@vibest/schema/page"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { userSender } from "../gates.ts"
import * as CallerChecks from "./caller.ts"
import { actorOf } from "./issue.ts"

export const AttentionHandler = HttpApiBuilder.group(VibestApi, "server.attention", (handlers) =>
  Effect.gen(function* () {
    const { project: scope, readProject } = yield* CallerChecks.Service
    const attention = yield* AttentionStore.Service
    const sessions = yield* Session.Service

    return handlers
      .handle("attention.open", ({ payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("attention.open")
          const caller = yield* Caller
          const sessionId = Predicate.isTagged(caller, "Session") ? caller.sessionId : undefined

          return yield* attention.open(project.id, sessionId, payload, yield* actorOf)
        }),
      )
      .handle("attention.reply", ({ params, payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("attention.reply")
          const item = yield* attention.get(project.id, params.attentionId)

          if (item.resolvedAt !== null)
            return yield* new Attention.InvalidAttention({ message: `${item.id} is already resolved` })

          if (item.sessionId === null)
            return yield* new Attention.InvalidAttention({ message: `${item.id} names no session to reply to` })
          yield* sessions.send(item.sessionId, payload.message, userSender(yield* Caller))

          return yield* attention.get(project.id, item.id)
        }),
      )
      .handle("attention.resolve", ({ payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("attention.resolve")

          return yield* attention.resolve(project.id, payload, yield* actorOf)
        }),
      )
      .handle("attention.list", ({ query }) =>
        Effect.gen(function* () {
          const project = yield* readProject("attention.list")
          const page = yield* pageRequest(query)

          const rows = yield* attention.list(project?.id, query.all === true, page)

          return pageReply(pageOf(rows, page.limit, (item) => [item.updatedAt, item.id]))
        }),
      )
  }),
)
