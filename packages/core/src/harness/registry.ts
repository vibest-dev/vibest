import { Id as HarnessId } from "@vibest/schema/harness"
import { addPluginHint, HarnessUnavailable } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import type { HarnessDefinition, HarnessesDomain } from "../plugin/domains.ts"
import * as Registry from "../plugin/registry.ts"

export * as Harnesses from "./registry.ts"

export const pulls = (definition: HarnessDefinition | undefined) => definition?.delivery === "pull"

export const unprovided = (id: string, loaded: ReadonlyArray<HarnessDefinition>) =>
  new HarnessUnavailable({
    harness: id,
    message: `no plugin provides harness ${id}; loaded: ${loaded.map((definition) => definition.id).join(", ") || "none"}; ${addPluginHint}`,
  })

export const make: Effect.Effect<HarnessesDomain> = Effect.sync(() => {
  const registry = Registry.definitions<HarnessDefinition>("harness")

  const loaded = <A extends { readonly id: string }>(definition: A) => ({
    ...definition,
    id: HarnessId.make(definition.id),
  })

  const find = (id: string | null | undefined) => {
    const found = id ? registry.get().find((definition) => definition.id === id) : undefined

    return found === undefined ? undefined : loaded(found)
  }

  return {
    get all() {
      return registry.get().map(loaded)
    },
    get: Effect.fn("Harnesses.get")((id) =>
      Effect.suspend(() => {
        const found = find(id)

        return found === undefined ? Effect.fail(unprovided(id, registry.get())) : Effect.succeed(found)
      }),
    ),
    find,
    transform: registry.transform,
  }
})

export type Interface = HarnessesDomain

export class Service extends Context.Service<Service, Interface>()("vibest/Harnesses") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
