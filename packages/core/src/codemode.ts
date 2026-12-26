import type { CodeMode as CodeModeSchema } from "@vibest/schema/codemode"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Result, type Schema, Scope } from "effect"

import { createLazyMcpDispatcher, mountMcpTools, type CodeModeTool } from "./codemode/mcp-bridge.ts"
import { Mcp } from "./mcp.ts"

export * as CodeMode from "./codemode.ts"

export type ToolDispatcher = (
  server: string,
  tool: string,
  args: Schema.Json | undefined,
) => Effect.Effect<Schema.Json | undefined, { readonly message: string }>

export type ToolPolicy = (path: string) => Result.Result<void, string>

export interface EngineExecuteInput {
  readonly code: string
  readonly callTool?: ToolDispatcher | undefined
  readonly allowTool?: ToolPolicy | undefined
  readonly bindings?: Schema.JsonObject | undefined
  readonly state?: Schema.JsonObject | undefined
  readonly limits?: CodeModeSchema.ExecutionLimits | undefined
}

export interface ExecuteOptions {
  readonly allowTool?: ToolPolicy | undefined
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly allowedExternalServers?: ReadonlyArray<string> | undefined
}

export interface BuiltinToolsProvider {
  readonly namespace: string
  readonly allowlist: Effect.Effect<{
    readonly tools: ReadonlyArray<CodeModeTool>
    readonly problems: ReadonlyArray<string>
  }>
  readonly execute: (input: {
    readonly tool: string
    readonly args: Schema.Json | undefined
    readonly headers?: Readonly<Record<string, string>> | undefined
  }) => Effect.Effect<Schema.Json | undefined, { readonly message: string }>
}

export const BuiltinTools = Context.Reference<BuiltinToolsProvider | undefined>("@vibest/CodeMode/BuiltinTools", {
  defaultValue: () => undefined,
})

export const builtinToolsNode = LayerNode.make({
  service: BuiltinTools,
  layer: Layer.succeed(BuiltinTools, undefined),
  deps: [],
})

export interface HostEngine {
  readonly execute: (input: EngineExecuteInput) => Effect.Effect<CodeModeSchema.ExecutionResult>
  readonly checkToolCalls: (
    code: string,
    tools: ReadonlyArray<CodeModeTool>,
    servers: ReadonlyArray<string>,
  ) => ReadonlyArray<string>
  readonly renderDeclarations: (tools: ReadonlyArray<CodeModeTool>) => string
}

export type HostFactory = () => Effect.Effect<HostEngine, never, Scope.Scope>

export class Host extends Context.Service<Host, HostFactory>()("@vibest/CodeModeHost") {}

export const hostNode = LayerNode.unbound(Host)

export interface Interface {
  readonly execute: (
    request: CodeModeSchema.ExecuteRequest,
    options?: ExecuteOptions,
  ) => Effect.Effect<CodeModeSchema.ExecutionResult>
  readonly check: (code: string) => Effect.Effect<Result.Result<void, string>>
  readonly declarations: (input?: {
    readonly servers?: ReadonlyArray<string> | undefined
    readonly allowedExternalServers?: ReadonlyArray<string> | undefined
  }) => Effect.Effect<CodeModeSchema.DeclarationsResult>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/CodeMode") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const mcp = yield* Mcp.Service
    const makeHost = yield* Host
    const builtinTools = yield* BuiltinTools
    const scope = yield* Effect.scope
    const getEngine = yield* Effect.cached(makeHost().pipe(Scope.provide(scope)))

    const partitionServers = (
      servers: ReadonlyArray<string> | undefined,
      allowedExternalServers?: ReadonlyArray<string> | undefined,
    ) => {
      if (servers === undefined || servers.length === 0) {
        return { includeBuiltin: builtinTools !== undefined, externalServers: allowedExternalServers }
      }

      const includeBuiltin = builtinTools !== undefined && servers.includes(builtinTools.namespace)

      const requestedExternal =
        builtinTools !== undefined ? servers.filter((name) => name !== builtinTools.namespace) : servers

      if (allowedExternalServers === undefined) {
        return { includeBuiltin, externalServers: requestedExternal }
      }

      const allowedSet = new Set(allowedExternalServers)

      return {
        includeBuiltin,
        externalServers: requestedExternal.filter((name) => allowedSet.has(name)),
      }
    }

    const execute = Effect.fn("CodeMode.execute")(function* (
      request: CodeModeSchema.ExecuteRequest,
      options?: ExecuteOptions,
    ): Effect.fn.Return<CodeModeSchema.ExecutionResult> {
      const { includeBuiltin, externalServers } = partitionServers(request.servers, options?.allowedExternalServers)

      const mcpDispatcher = yield* createLazyMcpDispatcher(mcp, { servers: externalServers })

      const callTool: ToolDispatcher = (server, tool, args) => {
        if (builtinTools !== undefined && server === builtinTools.namespace) {
          if (!includeBuiltin) {
            return Effect.fail({
              message: `Built-in server "${builtinTools.namespace}" is not included in the allowed servers list`,
            })
          }

          return builtinTools.execute({ tool, args, headers: options?.headers })
        }

        return mcpDispatcher(server, tool, args)
      }

      const engine = yield* getEngine

      return yield* engine.execute({
        code: request.code,
        callTool,
        ...(options?.allowTool !== undefined && { allowTool: options.allowTool }),
        ...(request.bindings !== undefined && { bindings: request.bindings }),
        ...(request.state !== undefined && { state: request.state }),
        ...(request.limits !== undefined && { limits: request.limits }),
      })
    })

    const declarations = Effect.fn("CodeMode.declarations")(function* (
      input: {
        readonly servers?: ReadonlyArray<string> | undefined
        readonly allowedExternalServers?: ReadonlyArray<string> | undefined
      } = {},
    ): Effect.fn.Return<CodeModeSchema.DeclarationsResult> {
      const { includeBuiltin, externalServers } = partitionServers(input.servers, input.allowedExternalServers)

      const mounted = yield* mountMcpTools(mcp, { servers: externalServers })

      const offered =
        includeBuiltin && builtinTools !== undefined ? yield* builtinTools.allowlist : { tools: [], problems: [] }

      const allTools = [...offered.tools, ...mounted.tools]

      const allServers = [
        ...(includeBuiltin && builtinTools !== undefined ? [builtinTools.namespace] : []),
        ...mounted.servers,
      ]

      const engine = yield* getEngine

      return {
        declarations: engine.renderDeclarations(allTools),
        servers: allServers,
        toolCount: allTools.length,
        problems: offered.problems,
      }
    })

    const mayReferenceTools = (code: string): boolean => code.includes("tools") || code.includes("\\u")

    const check = Effect.fn("CodeMode.check")(function* (code: string) {
      const needsTools = builtinTools !== undefined && mayReferenceTools(code)
      const tools = needsTools ? (yield* builtinTools.allowlist).tools : []

      const engine = yield* getEngine
      const problems = engine.checkToolCalls(code, tools, needsTools ? [builtinTools.namespace] : [])

      return problems.length === 0 ? Result.succeed(undefined) : Result.fail(problems.join("\n"))
    })

    return {
      execute,
      check,
      declarations,
    }
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Mcp.node, hostNode, builtinToolsNode],
})
