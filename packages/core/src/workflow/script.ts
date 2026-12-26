import { LayerNode } from "@vibest/util/layer-node"
import { Context, type Effect, type Schema } from "effect"

export * as WorkflowScript from "./script.ts"

export interface Failure {
  readonly message: string
}

export interface Agent {
  readonly ask: (args: ReadonlyArray<unknown>) => Effect.Effect<Schema.Json, Failure>
}

export type Start = (args: ReadonlyArray<unknown>, tasks: "one" | "several") => Agent

export interface Interface {
  readonly check: (code: string) => Effect.Effect<string | undefined>
  readonly run: (code: string, start: Start) => Effect.Effect<Schema.Json, Failure>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/WorkflowScript") {}

export const node = LayerNode.unbound(Service)
