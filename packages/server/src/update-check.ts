import type { Server } from "@vibest/schema/server"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, type Effect } from "effect"

export * as UpdateCheck from "./update-check.ts"

export type Interface = Effect.Effect<Server.Update>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/UpdateCheck") {}

export const node = LayerNode.unbound(Service)
