import { CodeMode } from "@vibest/schema/codemode"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { ProjectHeaders } from "../protocol.ts"

const endpoints = HttpApiGroup.make("server.codemode").add(
  HttpApiEndpoint.post("codemode.execute", "/api/codemode/execute", {
    headers: ProjectHeaders,
    payload: CodeMode.ExecuteBody,
    success: CodeMode.ExecutionResult,
    error: [Forbidden],
  }).pipe(
    described("Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools", "agent"),
  ),
  HttpApiEndpoint.get("codemode.declarations", "/api/codemode/declarations", {
    headers: ProjectHeaders,
    query: { server: Schema.optional(Schema.String) },
    success: CodeMode.DeclarationsResult,
    error: [Forbidden],
  }).pipe(
    described("Render TypeScript declarations for MCP tools available in CodeMode", "agent", { codemode: "offered" }),
  ),
)

export type CodeModeEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const CodeModeGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "codemode" }))
