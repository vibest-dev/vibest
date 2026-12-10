import { Subscription } from "@vibest/schema/subscription"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.subscription").add(
  HttpApiEndpoint.get("subscription.list", "/api/subscription", {
    success: Page("SubscriptionPage", Subscription),
  }).pipe(described("List harness subscription accounts and their usage limits", "open", { codemode: "offered" })),
)

export type SubscriptionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const SubscriptionGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({ title: "subscription", description: "Harness subscription accounts and their usage limits" }),
  )
