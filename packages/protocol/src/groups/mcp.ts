import { Mcp } from "@vibest/schema/mcp"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"

const ServerPath = { server: Schema.String }
const ServerToolPath = { server: Schema.String, tool: Schema.String }

export const McpGroup = HttpApiGroup.make("server.mcp")
  .add(
    HttpApiEndpoint.get("mcp.list", "/api/mcp", {
      query: { directory: Schema.optional(Schema.String) },
      success: Schema.Array(Mcp.ServerInfo),
    }).pipe(described("List configured MCP servers")),
  )
  .add(
    HttpApiEndpoint.put("mcp.add", "/api/mcp/:server", {
      params: ServerPath,
      payload: Mcp.ServerConfig,
      success: Mcp.ServerInfo,
      error: [Forbidden, Mcp.ConfigError],
    })
      .middleware(UserMiddleware)
      .pipe(described("Add or update an MCP server")),
  )
  .add(
    HttpApiEndpoint.delete("mcp.remove", "/api/mcp/:server", {
      params: ServerPath,
      success: Schema.Void,
      error: [Forbidden, Mcp.NotFoundError],
    })
      .middleware(UserMiddleware)
      .pipe(described("Remove an MCP server")),
  )
  .add(
    HttpApiEndpoint.post("mcp.connect", "/api/mcp/:server/connect", {
      params: ServerPath,
      payload: Schema.optional(Schema.Struct({ directory: Schema.optional(Schema.String) })),
      success: Mcp.ServerInfo,
      error: [Forbidden, Mcp.NotFoundError],
    }).pipe(described("Connect an MCP server")),
  )
  .add(
    HttpApiEndpoint.post("mcp.disconnect", "/api/mcp/:server/disconnect", {
      params: ServerPath,
      success: Schema.Void,
      error: [Forbidden, Mcp.NotFoundError],
    }).pipe(described("Disconnect an MCP server")),
  )
  .add(
    HttpApiEndpoint.get("mcp.tools", "/api/mcp/tools", {
      query: {
        server: Schema.optional(Schema.String),
        directory: Schema.optional(Schema.String),
      },
      success: Schema.Array(Mcp.ToolInfo),
      error: [Forbidden, Mcp.NotFoundError],
    }).pipe(described("List MCP tools")),
  )
  .add(
    HttpApiEndpoint.get("mcp.search", "/api/mcp/search", {
      query: {
        q: Schema.String,
        directory: Schema.optional(Schema.String),
      },
      success: Schema.Array(Mcp.ToolInfo),
    }).pipe(described("Search MCP tools")),
  )
  .add(
    HttpApiEndpoint.get("mcp.describe", "/api/mcp/:server/tools/:tool", {
      params: ServerToolPath,
      query: { directory: Schema.optional(Schema.String) },
      success: Mcp.ToolInfo,
      error: [Forbidden, Mcp.NotFoundError, Mcp.ToolNotFoundError],
    }).pipe(described("Describe an MCP tool")),
  )
  .add(
    HttpApiEndpoint.post("mcp.call", "/api/mcp/:server/tools/:tool/call", {
      params: ServerToolPath,
      payload: Schema.Struct({
        arguments: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
        directory: Schema.optional(Schema.String),
        maxBytes: Schema.optional(Schema.Number),
        scratchpadDir: Schema.optional(Schema.String),
      }),
      success: Mcp.CallResult,
      error: [Forbidden, Mcp.NotFoundError, Mcp.ToolCallError, Mcp.AuthError],
    }).pipe(described("Call an MCP tool")),
  )
  .add(
    HttpApiEndpoint.get("mcp.events", "/api/mcp/:server/events", {
      params: ServerPath,
      query: { directory: Schema.optional(Schema.String) },
      success: Schema.Array(Mcp.EventType),
      error: [Forbidden, Mcp.NotFoundError, Mcp.ToolCallError],
    }).pipe(described("List MCP server event types")),
  )
  .add(
    HttpApiEndpoint.get("mcp.skills", "/api/mcp/:server/skills", {
      params: ServerPath,
      query: { directory: Schema.optional(Schema.String) },
      success: Schema.Array(Mcp.SkillEntry),
      error: [Forbidden, Mcp.NotFoundError, Mcp.ToolCallError],
    }).pipe(described("List SEP-2640 skills advertised by an MCP server")),
  )
  .add(
    HttpApiEndpoint.post("mcp.read", "/api/mcp/:server/resources/read", {
      params: ServerPath,
      payload: Schema.Struct({
        uri: Schema.String,
        directory: Schema.optional(Schema.String),
        maxBytes: Schema.optional(Schema.Number),
        scratchpadDir: Schema.optional(Schema.String),
      }),
      success: Mcp.ReadResourceResult,
      error: [Forbidden, Mcp.NotFoundError, Mcp.ToolCallError, Mcp.AuthError],
    }).pipe(described("Read a skill:// or MCP resource URI with digest check")),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "mcp" }))
