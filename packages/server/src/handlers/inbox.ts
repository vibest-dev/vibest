import { Inbox } from "@vibest/core/inbox"
import { VibestApi } from "@vibest/protocol/api"
import { AgentCaller } from "@vibest/protocol/middleware"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { processOf, reader } from "../gates.ts"

export const InboxHandler = HttpApiBuilder.group(VibestApi, "server.inbox", (handlers) =>
  Effect.gen(function* () {
    const inbox = yield* Inbox.Service

    return handlers
      .handle("inbox.take", ({ payload }) =>
        Effect.gen(function* () {
          const { sessionId } = yield* AgentCaller
          const request = yield* HttpServerRequest.HttpServerRequest

          return payload.wake === undefined
            ? yield* inbox.take(sessionId, processOf(reader(request.headers)), payload.turn === true)
            : yield* inbox.takeWoken(sessionId, payload.wake)
        }),
      )
      .handle("inbox.wait", () =>
        Effect.gen(function* () {
          const { sessionId } = yield* AgentCaller
          const request = yield* HttpServerRequest.HttpServerRequest

          const waited = yield* inbox.wait(sessionId, processOf(reader(request.headers)))

          if (waited === undefined || waited === "ready") return { ready: waited === "ready" }

          return {
            ready: false,
            ...("interrupt" in waited ? { interruptExecutionId: waited.interrupt } : { controls: waited.controls }),
          }
        }),
      )
      .handle("inbox.subscribe", () =>
        Effect.gen(function* () {
          const { sessionId } = yield* AgentCaller
          const request = yield* HttpServerRequest.HttpServerRequest

          return inbox.stream(sessionId, processOf(reader(request.headers)))
        }),
      )
  }),
)
