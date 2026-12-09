import { Subscriptions } from "@vibest/core/harness/subscriptions"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const SubscriptionHandler = HttpApiBuilder.group(VibestApi, "server.subscription", (handlers) =>
  Effect.gen(function* () {
    const subscriptions = yield* Subscriptions.Service

    return handlers.handle("subscription.list", () =>
      subscriptions.read.pipe(Effect.map((data) => pageReply({ data }))),
    )
  }),
)
