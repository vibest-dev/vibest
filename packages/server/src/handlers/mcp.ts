import { Mcp } from "@vibest/core/mcp"
import { ToolOutput } from "@vibest/core/tool-output"
import { VibestApi } from "@vibest/protocol/api"
import { UserCaller } from "@vibest/protocol/middleware"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { agentOutput } from "./agent-output.ts"
import * as CallerChecks from "./caller.ts"

export const McpHandler = HttpApiBuilder.group(VibestApi, "server.mcp", (handlers) =>
  Effect.gen(function* () {
    const mcp = yield* Mcp.Service
    const toolOutput = yield* ToolOutput.Service
    const checks = yield* CallerChecks.Service

    return handlers
      .handle("mcp.list", () =>
        Effect.gen(function* () {
          const scope = yield* checks.mcpScope
          const items = yield* mcp.list(yield* checks.mcpDirectory)

          return Option.isSome(scope) ? items.filter((item) => scope.value.allowed.has(item.name)) : items
        }),
      )
      .handle("mcp.add", ({ params, payload }) => UserCaller.use(() => mcp.add(params.server, payload)))
      .handle("mcp.remove", ({ params }) => UserCaller.use(() => mcp.remove(params.server)))
      .handle("mcp.connect", ({ params }) =>
        checks.requireMcpServer("mcp.connect", params.server).pipe(
          Effect.andThen(checks.mcpDirectory),
          Effect.flatMap((directory) => mcp.connect(params.server, directory)),
        ),
      )
      .handle("mcp.disconnect", ({ params }) =>
        checks.requireMcpServer("mcp.disconnect", params.server).pipe(Effect.andThen(mcp.disconnect(params.server))),
      )
      .handle("mcp.tools", ({ query }) =>
        Effect.gen(function* () {
          if (query.server !== undefined) {
            yield* checks.requireMcpServer("mcp.tools", query.server)

            return yield* mcp.tools(query.server, yield* checks.mcpDirectory)
          }

          const scope = yield* checks.mcpScope
          const tools = yield* mcp.tools(undefined, yield* checks.mcpDirectory)

          return Option.isSome(scope) ? tools.filter((tool) => scope.value.allowed.has(tool.server)) : tools
        }),
      )
      .handle("mcp.search", ({ query }) =>
        Effect.gen(function* () {
          const scope = yield* checks.mcpScope
          const hits = yield* mcp.search(query.q, yield* checks.mcpDirectory)

          return Option.isSome(scope) ? hits.filter((hit) => scope.value.allowed.has(hit.server)) : hits
        }),
      )
      .handle("mcp.describe", ({ params }) =>
        checks.requireMcpServer("mcp.describe", params.server).pipe(
          Effect.andThen(checks.mcpDirectory),
          Effect.flatMap((directory) => mcp.describe(params.server, params.tool, directory)),
        ),
      )
      .handle("mcp.call", ({ params, payload }) =>
        checks.requireMcpServer("mcp.call", params.server).pipe(
          Effect.andThen(checks.mcpDirectory),
          Effect.flatMap((directory) =>
            mcp.call({ server: params.server, tool: params.tool, args: payload.arguments, directory }),
          ),
          Effect.flatMap((result) =>
            agentOutput.pipe(
              Effect.flatMap(({ redact, projectId }) =>
                toolOutput.truncateCallResult({
                  redact,
                  server: params.server,
                  tool: params.tool,
                  result,
                  maxBytes: payload.maxBytes,
                  projectId,
                }),
              ),
            ),
          ),
        ),
      )
      .handle("mcp.events", ({ params }) =>
        checks.requireMcpServer("mcp.events", params.server).pipe(
          Effect.andThen(checks.mcpDirectory),
          Effect.flatMap((directory) => mcp.events(params.server, directory)),
        ),
      )
      .handle("mcp.skills", ({ params }) =>
        checks.requireMcpServer("mcp.skills", params.server).pipe(
          Effect.andThen(checks.mcpDirectory),
          Effect.flatMap((directory) => mcp.skills(params.server, directory)),
        ),
      )
      .handle("mcp.read", ({ params, payload }) =>
        checks.requireMcpServer("mcp.read", params.server).pipe(
          Effect.andThen(checks.mcpDirectory),
          Effect.flatMap((directory) => mcp.read({ server: params.server, uri: payload.uri, directory })),
          Effect.flatMap((result) =>
            agentOutput.pipe(
              Effect.flatMap(({ redact, projectId }) =>
                toolOutput.truncateResourceResult({
                  redact,
                  server: params.server,
                  uri: payload.uri,
                  result,
                  maxBytes: payload.maxBytes,
                  projectId,
                }),
              ),
            ),
          ),
        ),
      )
  }),
)
