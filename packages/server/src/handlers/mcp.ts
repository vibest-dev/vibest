import { Mcp } from "@vibest/core/mcp"
import { ToolOutput } from "@vibest/core/tool-output"
import { VibestApi } from "@vibest/protocol/api"
import { UserCaller } from "@vibest/protocol/middleware"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { pageReply } from "@vibest/schema/page"
import { Effect, Option } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { agentOutput } from "./agent-output.ts"
import * as CallerChecks from "./caller.ts"

export const McpHandler = HttpApiBuilder.group(VibestApi, "server.mcp", (handlers) =>
  Effect.gen(function* () {
    const mcp = yield* Mcp.Service
    const toolOutput = yield* ToolOutput.Service
    const checks = yield* CallerChecks.Service

    const boundedInfo = (info: McpSchema.ServerInfo) =>
      agentOutput.pipe(Effect.flatMap(({ projectId }) => toolOutput.boundServerInfo(info, projectId)))

    const boundedErrors = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.catchIf(
        effect,
        (error): error is Extract<E, McpSchema.ToolCallError> => error instanceof McpSchema.ToolCallError,
        (error) =>
          agentOutput.pipe(
            Effect.flatMap(({ projectId }) =>
              toolOutput.boundText({ text: error.message, label: `${error.server}_${error.tool}_error`, projectId }),
            ),
            Effect.flatMap((message) =>
              Effect.fail(new McpSchema.ToolCallError({ server: error.server, tool: error.tool, message })),
            ),
          ),
      )

    return handlers
      .handle("mcp.list", () =>
        Effect.gen(function* () {
          const scope = yield* checks.mcpScope
          const items = yield* mcp.list()
          const visible = Option.isSome(scope) ? items.filter((item) => scope.value.allowed.has(item.name)) : items

          return {
            ...pageReply({ data: yield* Effect.forEach(visible, boundedInfo) }),
            problems: Option.isSome(scope) ? [] : yield* mcp.configProblems,
          }
        }),
      )
      .handle("mcp.add", ({ params, payload }) => UserCaller.use(() => mcp.add(params.server, payload)))
      .handle("mcp.remove", ({ params }) => UserCaller.use(() => mcp.remove(params.server)))
      .handle("mcp.connect", ({ params }) =>
        checks
          .requireMcpServer("mcp.connect", params.server)
          .pipe(Effect.andThen(mcp.connect(params.server)), Effect.flatMap(boundedInfo)),
      )
      .handle("mcp.disconnect", ({ params }) =>
        checks.requireMcpServer("mcp.disconnect", params.server).pipe(Effect.andThen(mcp.disconnect(params.server))),
      )
      .handle("mcp.tools", ({ query }) =>
        Effect.gen(function* () {
          if (query.server !== undefined) {
            yield* checks.requireMcpServer("mcp.tools", query.server)

            return pageReply({ data: yield* mcp.tools(query.server) })
          }

          const scope = yield* checks.mcpScope
          const tools = yield* mcp.tools()

          return pageReply({
            data: Option.isSome(scope) ? tools.filter((tool) => scope.value.allowed.has(tool.server)) : tools,
          })
        }),
      )
      .handle("mcp.search", ({ query }) =>
        Effect.gen(function* () {
          const scope = yield* checks.mcpScope
          const hits = yield* mcp.search(query.query)

          return pageReply({
            data: Option.isSome(scope) ? hits.filter((hit) => scope.value.allowed.has(hit.server)) : hits,
          })
        }),
      )
      .handle("mcp.describe", ({ params }) =>
        checks
          .requireMcpServer("mcp.describe", params.server)
          .pipe(Effect.andThen(mcp.describe(params.server, params.tool))),
      )
      .handle("mcp.call", ({ params, payload }) =>
        checks.requireMcpServer("mcp.call", params.server).pipe(
          Effect.andThen(
            mcp.call({
              server: params.server,
              tool: params.tool,
              args: payload.arguments,
            }),
          ),
          boundedErrors,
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
          Effect.andThen(mcp.events(params.server)),
          boundedErrors,
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("mcp.skills", ({ params }) =>
        checks.requireMcpServer("mcp.skills", params.server).pipe(
          Effect.andThen(mcp.skills(params.server)),
          boundedErrors,
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("mcp.read", ({ params, payload }) =>
        checks.requireMcpServer("mcp.read", params.server).pipe(
          Effect.andThen(
            mcp.read({
              server: params.server,
              uri: payload.uri,
            }),
          ),
          boundedErrors,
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
