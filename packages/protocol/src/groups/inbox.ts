import { InboxSignal, InboxTakeInput, InboxWaited, Taken } from "@vibest/schema/session"
import { HttpApiEndpoint, HttpApiSchema } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AgentMiddleware } from "../middleware.ts"

export const InboxGroup = callerGroup(
  "inbox",
  "A session's inbox of messages: take a batch, wait for one, subscribe to wakeups",
  HttpApiEndpoint.post("inbox.take", "/api/inbox/take", {
    payload: InboxTakeInput,
    success: [Taken, HttpApiSchema.NoContent],
    error: [Forbidden],
  })
    .middleware(AgentMiddleware)
    .pipe(described("Take next inbox batch", "session", { here: "process", raw: false })),
  HttpApiEndpoint.post("inbox.wait", "/api/inbox/wait", {
    success: InboxWaited,
    error: [Forbidden],
  })
    .middleware(AgentMiddleware)
    .pipe(
      described(
        "Wait until an inbox batch can be taken, idle or a steer during a turn, or vibestd interrupts the session",
        "session",
        {
          here: "process",
          raw: false,
        },
      ),
    ),
  HttpApiEndpoint.get("inbox.subscribe", "/api/inbox/subscribe", {
    success: HttpApiSchema.StreamSse({ data: InboxSignal, keepAlive: "15 seconds" }),
    error: [Forbidden],
  })
    .middleware(AgentMiddleware)
    .pipe(described("Subscribe to inbox wakeups and interrupts", "session", { here: "process", raw: false })),
)
