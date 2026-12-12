import { PluginInfo } from "@vibest/schema/plugin"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.plugin").add(
  HttpApiEndpoint.get("plugin.list", "/api/plugin", {
    success: Page("PluginPage", PluginInfo, { problems: Schema.Array(Schema.String) }),
  }).pipe(described("List loaded plugins", "open", { codemode: "offered" })),
)

export type PluginEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const PluginGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "plugin", description: "Loaded vibest plugins" }))
