import { Mcp } from "@vibest/schema/mcp"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const SERVER_HELP = "An MCP server's name, as vibest mcp list names it"
const MAX_BYTES_HELP = "Cut text content at this many bytes and write the whole output to a file"

const ServerPath = { server: Schema.String }
const ServerToolPath = { server: Schema.String, tool: Schema.String }
const ToolPage = Page("McpToolPage", Mcp.ToolInfo)

const endpoints = HttpApiGroup.make("server.mcp").add(
  HttpApiEndpoint.get("mcp.list", "/api/mcp", {
    success: Page("McpServerPage", Mcp.ServerInfo),
  }).pipe(
    described("List configured MCP servers", "agent", {
      codemode: "default",
      cli: { output: "page", about: "The configured MCP servers with their status, a page: {data, cursor}" },
    }),
  ),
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
    .pipe(
      described("Remove an MCP server", "user", {
        cli: {
          about: "Remove a configured MCP server from ~/.vibest/mcp.json and stop its connection",
          args: ["server"],
          fields: { server: SERVER_HELP },
        },
      }),
    ),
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
  }).pipe(
    described("List MCP tools", "agent", {
      codemode: "offered",
      cli: {
        output: "page",
        about: "The tools of every configured MCP server, or of one, a page: {data, cursor}",
        fields: { server: "Only this server's tools" },
      },
    }),
  ),
  HttpApiEndpoint.get("mcp.search", "/api/mcp/tool/search", {
    query: { q: Schema.String },
    success: ToolPage,
  }).pipe(
    described("Search MCP tools", "agent", {
      codemode: "offered",
      cli: {
        output: "page",
        about: "Search the cached tools of every configured MCP server, a page: {data, cursor}",
        args: ["q"],
        fields: { q: "The search text" },
      },
    }),
  ),
  HttpApiEndpoint.get("mcp.describe", "/api/mcp/server/:server/tool/:tool", {
    params: ServerToolPath,
    success: Mcp.ToolInfo,
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.McpToolNotFound],
  }).pipe(
    described("Describe an MCP tool", "agent", {
      codemode: "offered",
      cli: {
        output: "object",
        about: "One MCP tool: its description and input schema",
        args: ["server", "tool"],
        fields: { server: SERVER_HELP, tool: "The tool's name" },
      },
    }),
  ),
  HttpApiEndpoint.post("mcp.call", "/api/mcp/server/:server/tool/:tool/call", {
    params: ServerToolPath,
    payload: Schema.Struct({
      arguments: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
      maxBytes: Schema.optional(Schema.Number),
    }),
    success: Mcp.CallResult,
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.ToolCallError, Mcp.AuthError],
  }).pipe(
    described("Call an MCP tool", "agent", {
      cli: {
        output: "object",
        about: "Call an MCP tool and print its result",
        args: ["server", "tool", "arguments"],
        fields: {
          server: SERVER_HELP,
          tool: "The tool's name",
          arguments: "The tool's arguments, a JSON object",
          maxBytes: MAX_BYTES_HELP,
        },
      },
    }),
  ),
  HttpApiEndpoint.get("mcp.events", "/api/mcp/server/:server/event", {
    params: ServerPath,
    success: Page("McpEventPage", Mcp.EventType),
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.ToolCallError],
  }).pipe(
    described("List MCP server event types", "agent", {
      codemode: "offered",
      cli: {
        output: "page",
        about: "The SEP-3415 event types an MCP server offers, a page: {data, cursor}",
        args: ["server"],
        fields: { server: SERVER_HELP },
      },
    }),
  ),
  HttpApiEndpoint.get("mcp.skills", "/api/mcp/server/:server/skill", {
    params: ServerPath,
    success: Page("McpSkillPage", Mcp.SkillEntry),
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.ToolCallError],
  }).pipe(
    described("List SEP-2640 skills advertised by an MCP server", "agent", {
      codemode: "default",
      cli: {
        output: "page",
        about: "The SEP-2640 skills an MCP server advertises, a page: {data, cursor}",
        args: ["server"],
        fields: { server: SERVER_HELP },
      },
    }),
  ),
  HttpApiEndpoint.post("mcp.read", "/api/mcp/server/:server/resource/read", {
    params: ServerPath,
    payload: Schema.Struct({
      uri: Schema.String,
      maxBytes: Schema.optional(Schema.Number),
    }),
    success: Mcp.ReadResourceResult,
    error: [Forbidden, Mcp.McpServerNotFound, Mcp.ToolCallError, Mcp.AuthError],
  }).pipe(
    described("Read a skill:// or MCP resource URI with digest check", "agent", {
      codemode: "default",
      cli: {
        output: "object",
        about: "Read a SEP-2640 skill:// URI (with SHA-256 verification) or an MCP resource",
        args: ["server", "uri"],
        fields: { server: SERVER_HELP, uri: "The resource or skill:// URI", maxBytes: MAX_BYTES_HELP },
      },
    }),
  ),
)

export type McpEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const McpGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "mcp" }))
