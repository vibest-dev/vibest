import { AttentionStore } from "@vibest/core/attention/store"
import { AttentionUi } from "@vibest/core/attention/ui"
import { Session } from "@vibest/core/session"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { pageOf, pageReply, pageRequest } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const AttentionHandler = HttpApiBuilder.group(VibestApi, "server.attention", (handlers) =>
  Effect.gen(function* () {
    const { project: scope, projectOfItem, projectToRead, actor } = yield* CallerChecks.Service
    const attention = yield* AttentionStore.Service
    const ui = yield* AttentionUi.Service
    const sessions = yield* Session.Service

    return handlers
      .handle("attention.open", ({ payload }) =>
        Effect.gen(function* () {
          const caller = CallerChecks.callingSession(yield* Caller)

          if (caller !== undefined && !caller.here)
            return yield* new Forbidden({
              method: "attention.open",
              message: `session ${caller.sessionId} runs in another environment; it must ask for attention there`,
            })

          const project = yield* scope("attention.open")

          if (payload.ui !== undefined) yield* ui.messages(payload.ui)

          return yield* attention.open(project.id, caller?.sessionId, payload, yield* actor)
        }),
      )
      .handle("experimental.attention.ui", ({ params }) =>
        Effect.gen(function* () {
          const projectId = yield* projectOfItem("experimental.attention.ui", attention.anywhere(params.attentionId))

          return yield* ui.read(projectId, params.attentionId)
        }),
      )
      .handle("attention.resolve", ({ payload }) =>
        Effect.gen(function* () {
          const by = yield* actor

          const projectId =
            payload.attentionId === undefined
              ? (yield* scope("attention.resolve")).id
              : yield* projectOfItem("attention.resolve", attention.anywhere(payload.attentionId))

          if (payload.message === undefined)
            return pageReply({ data: yield* attention.resolve(projectId, payload, by) })
          const item = yield* attention.answerable(projectId, payload)
          yield* sessions
            .send(item.sessionId, payload.message, by, undefined, undefined, item)
            .pipe(Effect.catchTag("RequestConflict", Effect.die))

          return pageReply({ data: [yield* attention.get(projectId, item.attentionId)] })
        }),
      )
      .handle("attention.list", ({ query }) =>
        Effect.gen(function* () {
          const project = yield* projectToRead
          const page = yield* pageRequest(query)

          const rows = yield* attention.list(project?.id, query.resolved === true, page)

          return pageReply(pageOf(rows, page.limit, (item) => [item.updatedAt, item.attentionId]))
        }),
      )
  }),
)
