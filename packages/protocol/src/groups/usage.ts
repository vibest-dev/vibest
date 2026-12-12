import { Subscription } from "@vibest/schema/subscription"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.usage").add(
  HttpApiEndpoint.get("experimental.usage.list", "/api/experimental/usage", {
    success: Page("UsagePage", Subscription),
  }).pipe(described("List harness accounts and their usage limits", "open", { codemode: "offered" })),
)

export type UsageEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const UsageGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "usage", description: "Harness accounts and their usage limits" }))
