import { AttentionStore } from "@vibest/core/attention/store"
import { Session } from "@vibest/core/session"
import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import { Attention } from "@vibest/schema/attention"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"
import { actorOf } from "./task.ts"

export const AttentionHandler = HttpApiBuilder.group(VibestApi, "server.attention", (handlers) =>
  Effect.gen(function* () {
    const { scope, resolveAt, userDirectory } = yield* CallerChecks.Service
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
          const project = yield* resolveAt(yield* userDirectory("attention.reply", payload.directory))
          const item = yield* attention.get(project.id, params.ref)

          if (item.resolvedAt !== null)
            return yield* new Attention.InvalidAttention({ message: `${item.id} is already resolved` })

          if (item.sessionId === null)
            return yield* new Attention.InvalidAttention({ message: `${item.id} names no session to reply to` })
          yield* sessions.send(item.sessionId, payload.message, { type: "user" })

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
        scope("attention.list").pipe(Effect.flatMap((project) => attention.list(project.id, query.all === true))),
      )
      .handle("attention.get", ({ params }) =>
        scope("attention.get").pipe(Effect.flatMap((project) => attention.get(project.id, params.ref))),
      )
  }),
)
