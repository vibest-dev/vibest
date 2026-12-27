import { CodeMode } from "@vibest/schema/codemode"
import { ProjectNotFound } from "@vibest/schema/project"
import { Schema } from "effect"
import { HttpApiEndpoint } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { ProjectHeaders } from "../protocol.ts"

export const CodeModeGroup = callerGroup(
  "codemode",
  "Run JavaScript over MCP tools in the CodeMode sandbox, and its tool declarations",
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
