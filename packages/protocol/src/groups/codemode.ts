import { CodeMode } from "@vibest/schema/codemode"
import { ProjectNotFound } from "@vibest/schema/project"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { ProjectHeaders } from "../protocol.ts"

const endpoints = HttpApiGroup.make("server.codemode").add(
  HttpApiEndpoint.post("experimental.codemode.execute", "/api/experimental/codemode/execute", {
    payload: CodeMode.ExecuteBody,
    headers: ProjectHeaders,
    success: CodeMode.ExecutionResult,
    error: [Forbidden, ProjectNotFound, CodeMode.CodeFileNotFound],
  }).pipe(
    described("Execute JavaScript in the confined Psychoscript CodeMode sandbox with mounted MCP tools", "agent", {
      here: "process",
    }),
  ),
  HttpApiEndpoint.get("experimental.codemode.declarations", "/api/experimental/codemode/declarations", {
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
  .annotateMerge(
    OpenApi.annotations({
      title: "codemode",
      description: "Run JavaScript over MCP tools in the CodeMode sandbox, and its tool declarations",
    }),
  )
