import { AttentionStore } from "@vibest/core/attention/store"
import { Session } from "@vibest/core/session"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { Attention } from "@vibest/schema/attention"
import { pageOf, pageReply, pageRequest } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const AttentionHandler = HttpApiBuilder.group(VibestApi, "server.attention", (handlers) =>
  Effect.gen(function* () {
    const { project: scope, readProject, actor } = yield* CallerChecks.Service
    const attention = yield* AttentionStore.Service
    const sessions = yield* Session.Service

    return handlers
      .handle("attention.open", ({ payload }) =>
        Effect.gen(function* () {
          const caller = CallerChecks.callingSession(yield* Caller)

          if (caller !== undefined && !caller.here)
            return yield* new Forbidden({
              method: "attention.open",
              message: `session ${caller.sessionId} runs on another machine; it asks for attention there, where a reply reaches it`,
            })

          const project = yield* scope("attention.open")

          return yield* attention.open(project.id, caller?.sessionId, payload, yield* actor)
        }),
      )
      .handle("attention.reply", ({ params, payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("attention.reply")
          const item = yield* attention.get(project.id, params.attentionId)

          if (item.resolvedAt !== null)
            return yield* new Attention.InvalidAttention({ message: `${item.attentionId} is already resolved` })

          if (item.sessionId === null)
            return yield* new Attention.InvalidAttention({
              message: `${item.attentionId} names no session to reply to`,
            })
          yield* sessions.send(item.sessionId, payload.message, yield* actor)

          return yield* attention.get(project.id, item.attentionId)
        }),
      )
      .handle("attention.resolve", ({ payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("attention.resolve")

          return pageReply({ data: yield* attention.resolve(project.id, payload, yield* actor) })
        }),
      )
      .handle("attention.list", ({ query }) =>
        Effect.gen(function* () {
          const project = yield* readProject("attention.list")
          const page = yield* pageRequest(query)

          const rows = yield* attention.list(project?.id, query.resolved === true, page)

          return pageReply(pageOf(rows, page.limit, (item) => [item.updatedAt, item.attentionId]))
        }),
      )
  }),
)
