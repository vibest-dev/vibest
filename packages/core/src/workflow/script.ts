import { LayerNode } from "@vibest/util/layer-node"
import { Context, type Effect, type Schema } from "effect"

export * as WorkflowScript from "./script.ts"

export interface Failure {
  readonly message: string
}

export type Agent = (args: ReadonlyArray<unknown>) => Effect.Effect<Schema.Json, Failure>

export interface Interface {
  readonly check: (code: string) => string | undefined
  readonly run: (code: string, agent: Agent) => Effect.Effect<Schema.Json, Failure>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/WorkflowScript") {}

export const node = LayerNode.unbound(Service)
