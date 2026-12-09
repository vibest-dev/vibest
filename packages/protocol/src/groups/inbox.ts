import { InboxSignal, InboxWaited, Taken } from "@vibest/schema/session"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AgentMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.inbox").add(
  HttpApiEndpoint.post("inbox.take", "/api/inbox/take", {
    success: [Taken, HttpApiSchema.NoContent],
    error: [Forbidden],
  })
    .middleware(AgentMiddleware)
    .pipe(described("Take next inbox batch", "session")),
  HttpApiEndpoint.post("inbox.wait", "/api/inbox/wait", {
    success: InboxWaited,
    error: [Forbidden],
  })
    .middleware(AgentMiddleware)
    .pipe(described("Wait until an inbox batch can be taken or vibestd interrupts the session", "session")),
  HttpApiEndpoint.get("inbox.subscribe", "/api/inbox/subscribe", {
    success: HttpApiSchema.StreamSse({ data: InboxSignal, keepAlive: "15 seconds" }),
    error: [Forbidden],
  })
    .middleware(AgentMiddleware)
    .pipe(described("Subscribe to inbox wakeups and interrupts", "session")),
)

export type InboxEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const InboxGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "inbox",
      description: "A session's inbox of messages: take a batch, wait for one, subscribe to wakeups",
    }),
  )
