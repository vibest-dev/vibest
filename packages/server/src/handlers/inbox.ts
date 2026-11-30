import { Inbox } from "@vibest/core/inbox"
import { VibestApi } from "@vibest/protocol/api"
import { SessionCaller } from "@vibest/protocol/middleware"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { processOf, reader } from "../gates.ts"

export const InboxHandler = HttpApiBuilder.group(VibestApi, "server.inbox", (handlers) =>
  Effect.gen(function* () {
    const inbox = yield* Inbox.Service

    return handlers
      .handle("inbox.take", () =>
        Effect.gen(function* () {
          const { sessionId } = yield* SessionCaller
          const request = yield* HttpServerRequest.HttpServerRequest

          return yield* inbox.take(sessionId, processOf(reader(request.headers)))
        }),
      )
      .handle("inbox.subscribe", () => Effect.map(SessionCaller, ({ sessionId }) => inbox.stream(sessionId)))
  }),
)
