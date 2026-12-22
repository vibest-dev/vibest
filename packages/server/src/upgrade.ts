import type { EnvironmentUpgradeFailed } from "@vibest/schema/environment"
import type { Server } from "@vibest/schema/server"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, type Effect } from "effect"

export * as Upgrade from "./upgrade.ts"

export type Interface = (input: Server.UpgradeInput) => Effect.Effect<void, EnvironmentUpgradeFailed>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Upgrade") {}

export const node = LayerNode.unbound(Service)
