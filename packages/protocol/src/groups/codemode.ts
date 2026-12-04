import { CodeMode } from "@vibest/schema/codemode"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

export const CodeModeGroup = HttpApiGroup.make("server.codemode")
  .add(
    HttpApiEndpoint.post("codemode.execute", "/api/codemode/execute", {
      payload: CodeMode.ExecuteRequest,
      success: CodeMode.ExecutionResult,
      error: [Forbidden],
    }).pipe(described("Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools")),
  )
  .add(
    HttpApiEndpoint.get("codemode.declarations", "/api/codemode/declarations", {
      query: {
        directory: Schema.optional(Schema.String),
        server: Schema.optional(Schema.String),
      },
      success: CodeMode.DeclarationsResult,
      error: [Forbidden],
    }).pipe(described("Render TypeScript declarations for MCP tools available in CodeMode")),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "codemode" }))
