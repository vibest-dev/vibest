import { Taken } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { AgentMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

export const InboxGroup = HttpApiGroup.make("server.inbox")
  .add(
    HttpApiEndpoint.post("inbox.take", "/api/inbox/take", {
      success: [Taken, HttpApiSchema.NoContent],
      error: [Forbidden],
    })
      .middleware(AgentMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "inbox.take", summary: "Take next inbox batch" })),
  )
  .add(
    HttpApiEndpoint.post("inbox.wait", "/api/inbox/wait", {
      success: Schema.Struct({ ready: Schema.Boolean }),
      error: [Forbidden],
    })
      .middleware(AgentMiddleware)
      .annotateMerge(
        OpenApi.annotations({ identifier: "inbox.wait", summary: "Wait until an inbox batch can be taken" }),
      ),
  )
  .add(
    HttpApiEndpoint.get("inbox.subscribe", "/api/inbox/subscribe", {
      success: HttpApiSchema.StreamSse({ data: Schema.Null, keepAlive: "15 seconds" }),
      error: [Forbidden],
    })
      .middleware(AgentMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "inbox.subscribe", summary: "Subscribe to inbox wakeups" })),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "inbox" }))
