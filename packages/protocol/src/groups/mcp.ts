import { Mcp } from "@vibest/schema/mcp"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const ServerPath = { server: Schema.String }
const ServerToolPath = { server: Schema.String, tool: Schema.String }
const ToolPage = Page("McpToolPage", Mcp.ToolInfo)

const endpoints = HttpApiGroup.make("server.mcp").add(
  HttpApiEndpoint.get("mcp.list", "/api/mcp", {
    success: Page("McpServerPage", Mcp.ServerInfo),
  }).pipe(described("List configured MCP servers", "agent", { codemode: "default" })),
  HttpApiEndpoint.put("mcp.add", "/api/mcp/server/:server", {
    params: ServerPath,
    payload: Mcp.ServerConfig,
    success: Mcp.ServerInfo,
    error: [Forbidden, Mcp.ConfigError],
  })
    .middleware(UserMiddleware)
    .pipe(described("Add or update an MCP server", "user")),
  HttpApiEndpoint.delete("mcp.remove", "/api/mcp/server/:server", {
    params: ServerPath,
    success: Schema.Void,
    error: [Forbidden, Mcp.McpServerNotFound],
  })
    .middleware(UserMiddleware)
    .pipe(described("Remove an MCP server", "user")),
  HttpApiEndpoint.post("mcp.connect", "/api/mcp/server/:server/connect", {
    params: ServerPath,
    success: Mcp.ServerInfo,
    error: [Forbidden, Mcp.McpServerNotFound],
  }).pipe(described("Connect an MCP server", "agent")),
  HttpApiEndpoint.post("mcp.disconnect", "/api/mcp/server/:server/disconnect", {
    params: ServerPath,
    success: Schema.Void,
    error: [Forbidden, Mcp.McpServerNotFound],
  }).pipe(described("Disconnect an MCP server", "agent")),
  HttpApiEndpoint.get("mcp.tools", "/api/mcp/tool", {
    query: { server: Schema.optional(Schema.String) },
    success: ToolPage,
    error: [Forbidden, Mcp.McpServerNotFound],
  }).pipe(described("List MCP tools", "agent", { codemode: "offered" })),
  HttpApiEndpoint.get("mcp.search", "/api/mcp/tool/search", {
    query: { query: Schema.String },
    success: ToolPage,
  }).pipe(described("Search MCP tools", "agent", { codemode: "offered" })),
  HttpApiEndpoint.get("mcp.describe", "/api/mcp/server/:server/tool/:tool", {
    params: ServerToolPath,
    success: Mcp.ToolInfo,
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.McpToolNotFound],
  }).pipe(described("Describe an MCP tool", "agent", { codemode: "offered" })),
  HttpApiEndpoint.post("mcp.call", "/api/mcp/server/:server/tool/:tool/call", {
    params: ServerToolPath,
    payload: Schema.Struct({
      arguments: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
      maxBytes: Schema.optional(Schema.Number),
    }),
    success: Mcp.CallResult,
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.ToolCallError, Mcp.AuthError],
  }).pipe(described("Call an MCP tool", "agent")),
  HttpApiEndpoint.get("mcp.events", "/api/mcp/server/:server/event", {
    params: ServerPath,
    success: Page("McpEventPage", Mcp.EventType),
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.ToolCallError],
  }).pipe(described("List MCP server event types", "agent", { codemode: "offered" })),
  HttpApiEndpoint.get("mcp.skills", "/api/mcp/server/:server/skill", {
    params: ServerPath,
    success: Page("McpSkillPage", Mcp.SkillEntry),
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.ToolCallError],
  }).pipe(described("List SEP-2640 skills advertised by an MCP server", "agent", { codemode: "default" })),
  HttpApiEndpoint.post("mcp.read", "/api/mcp/server/:server/resource/read", {
    params: ServerPath,
    payload: Schema.Struct({
      uri: Schema.String,
      maxBytes: Schema.optional(Schema.Number),
    }),
    success: Mcp.ReadResourceResult,
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.ToolCallError, Mcp.AuthError],
  }).pipe(described("Read a skill:// or MCP resource URI with digest check", "agent", { codemode: "default" })),
)

export type McpEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const McpGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "mcp",
      description: "MCP servers: add, connect, list and call tools, read resources and skills, list events",
    }),
  )
