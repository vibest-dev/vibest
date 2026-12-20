import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, type Scope } from "effect"

export * as McpOAuthCallback from "./oauth-callback.ts"

export interface Options {
  readonly redirectPath: string
  readonly requestedPort: number
  readonly expectedState: string
  readonly onCallback: (
    code: string,
    iss: string | undefined,
    host: string,
  ) => Effect.Effect<void, { readonly message: string }>
}

export interface Listener {
  readonly port: number
}

export interface Interface {
  readonly listen: (options: Options) => Effect.Effect<Listener | undefined, never, Scope.Scope>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/mcp/McpOAuthCallback") {}

export const none = Layer.succeed(Service, Service.of({ listen: () => Effect.succeed(undefined) }))

export const node = LayerNode.unbound(Service)
