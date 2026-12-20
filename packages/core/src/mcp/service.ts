import type { Mcp } from "@vibest/schema/mcp"
import { ServiceUnavailable } from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, type Schema, type Stream } from "effect"

import type { Bus } from "../bus.ts"

export * as McpService from "./service.ts"

export interface Interface {
  readonly awaitStartup: () => Effect.Effect<void>
  readonly list: () => Effect.Effect<ReadonlyArray<Mcp.ServerInfo>>
  readonly configProblems: Effect.Effect<ReadonlyArray<string>>
  readonly add: (server: string, config: Mcp.ServerConfig) => Effect.Effect<Mcp.ServerInfo, Mcp.ConfigError>
  readonly remove: (server: string) => Effect.Effect<void, Mcp.McpServerNotFound | Mcp.ConfigError>
  readonly connect: (server: string) => Effect.Effect<Mcp.ServerInfo, Mcp.McpServerNotFound>
  readonly disconnect: (server: string) => Effect.Effect<void, Mcp.McpServerNotFound>
  readonly tools: (server?: string) => Effect.Effect<ReadonlyArray<Mcp.ToolInfo>, Mcp.McpServerNotFound>
  readonly search: (query: string) => Effect.Effect<ReadonlyArray<Mcp.ToolInfo>>
  readonly describe: (
    server: string,
    tool: string,
  ) => Effect.Effect<Mcp.ToolInfo, Mcp.McpServerNotFound | Mcp.McpToolNotFound>
  readonly call: (input: {
    readonly server: string
    readonly tool: string
    readonly args?: Schema.JsonObject | undefined
  }) => Effect.Effect<Mcp.CallResult, Mcp.McpServerNotFound | Mcp.ToolCallError | Mcp.AuthError>
  readonly events: (
    server: string,
  ) => Effect.Effect<ReadonlyArray<Mcp.EventType>, Mcp.McpServerNotFound | Mcp.ToolCallError>
  readonly eventStream: (input: {
    readonly server: string
    readonly name: string
    readonly arguments?: Schema.JsonObject | undefined
    readonly cursor?: string | null | undefined
    readonly maxAgeMs?: number | undefined
  }) => Stream.Stream<Mcp.EventMessage, Mcp.McpServerNotFound | Mcp.ToolCallError>
  readonly skills: (
    server: string,
  ) => Effect.Effect<ReadonlyArray<Mcp.SkillEntry>, Mcp.McpServerNotFound | Mcp.ToolCallError>
  readonly read: (input: {
    readonly server: string
    readonly uri: string
  }) => Effect.Effect<Mcp.ReadResourceResult, Mcp.McpServerNotFound | Mcp.ToolCallError | Mcp.AuthError>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Mcp") {}

export const node = LayerNode.unbound<Service, Interface, LayerNode.Error<typeof Bus.node> | ServiceUnavailable>(
  Service,
)
