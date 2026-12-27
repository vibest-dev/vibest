import { Subscription } from "@vibest/schema/subscription"
import { HttpApiEndpoint } from "effect/http-api"

import { described, protocolGroup } from "../endpoint.ts"
import { Page } from "../page.ts"

export const UsageGroup = protocolGroup(
  "usage",
  "Harness accounts and their usage limits",
  HttpApiEndpoint.get("experimental.usage.list", "/api/experimental/usage", {
    success: Page("UsagePage", Subscription),
  }).pipe(described("List harness accounts and their usage limits", "open", { codemode: "offered" })),
)
