import { Subscription } from "@vibest/schema/subscription"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.subscription").add(
  HttpApiEndpoint.get("subscription.list", "/api/subscription", {
    success: Schema.Array(Subscription),
  }).pipe(described("List harness subscriptions", "open", { codemode: "offered" })),
)

export type SubscriptionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const SubscriptionGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "subscription" }))
