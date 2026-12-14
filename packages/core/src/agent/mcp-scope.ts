import { Effect, Option } from "effect"

import type { SessionStore } from "../session/store.ts"
import type { Agents } from "./registry.ts"

export interface AgentMcpScope {
  readonly agent: string
  readonly allowed: ReadonlySet<string>
  readonly elsewhere?: true
}

export const elsewhereMcpScope = (sessionId: string): AgentMcpScope => ({
  agent: sessionId,
  allowed: new Set(),
  elsewhere: true,
})

export const mcpDisallowedMessage = (scope: AgentMcpScope, server: string) =>
  scope.elsewhere
    ? `session ${scope.agent} runs in another environment: its agent's MCP servers are known only there, so MCP server "${server}" is not used here`
    : `agent "${scope.agent}" does not allow MCP server "${server}"`

export const sessionMcpScope = (
  sessionStore: SessionStore.Interface,
  agents: Agents.Interface,
  sessionId: string,
): Effect.Effect<Option.Option<AgentMcpScope>> =>
  Effect.map(sessionStore.sessionIdentity(sessionId), (session) => {
    if (session === undefined) return Option.none()
    const definition = agents.find(session.agent)

    if (definition?.mcpServers === undefined) return Option.none()

    return Option.some({ agent: session.agent, allowed: new Set(definition.mcpServers) })
  })
