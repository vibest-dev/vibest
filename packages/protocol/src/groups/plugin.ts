import { PluginInfo } from "@vibest/schema/plugin"
import { Schema } from "effect"
import { HttpApiEndpoint } from "effect/http-api"

import { described, protocolGroup } from "../endpoint.ts"
import { Page } from "../page.ts"

export const PluginGroup = protocolGroup(
  "plugin",
  "Loaded vibest plugins",
  HttpApiEndpoint.get("plugin.list", "/api/plugin", {
    success: Page("PluginPage", PluginInfo, { problems: Schema.Array(Schema.String) }),
  }).pipe(described("List loaded plugins", "open", { codemode: "offered" })),
)
