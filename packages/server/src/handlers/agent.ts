import { Agents } from "@vibest/core/agent/registry"
import { Mcp } from "@vibest/core/mcp"
import { Session } from "@vibest/core/session"
import { VibestApi } from "@vibest/protocol/api"
import { UserCaller } from "@vibest/protocol/middleware"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const AgentHandler = HttpApiBuilder.group(VibestApi, "server.agent", (handlers) =>
  Effect.gen(function* () {
    const agents = yield* Agents.Service
    const mcp = yield* Mcp.Service
    const sessions = yield* Session.Service

    return handlers
      .handle("agent.list", () =>
        Effect.gen(function* () {
          const configured = yield* mcp.list()
          const configuredByName = new Map(configured.map((server) => [String(server.name), server]))

          return {
            ...pageReply({
              data: agents.all.map(
                ({ id, description, plugin, harness, provider, model, mcpServers, warnings, system }) => {
                  const combinedWarnings = [...(warnings ?? [])]

                  if (mcpServers !== undefined) {
                    for (const name of mcpServers) {
                      const info = configuredByName.get(name)

                      if (info === undefined) {
                        combinedWarnings.push(`mcpServers entry "${name}" is not configured in vibest mcp`)
                      } else if (info.disabled === true) {
                        combinedWarnings.push(`mcpServers entry "${name}" is disabled in vibest mcp`)
                      }
                    }
                  }

                  return {
                    agentId: id,
                    description,
                    plugin,
                    ...(harness !== undefined && { harness }),
                    ...(provider !== undefined && { provider }),
                    ...(model !== undefined && { model }),
                    ...(mcpServers !== undefined && { mcpServers }),
                    ...(combinedWarnings.length > 0 && { warnings: combinedWarnings }),
                    system,
                  }
                },
              ),
            }),
            invalid: agents.invalid.map(({ id, source, error, plugin }) => ({
              ...(id !== undefined && { agentId: id }),
              source,
              error,
              plugin,
            })),
          }
        }),
      )
      .handle("agent.outdated", () =>
        UserCaller.use(() => sessions.outdated).pipe(Effect.map((data) => pageReply({ data }))),
      )
      .handle("agent.restart", ({ payload: { sessionIds, afterPid } }) =>
        UserCaller.use(() => sessions.restart(sessionIds, afterPid)),
      )
  }),
)
