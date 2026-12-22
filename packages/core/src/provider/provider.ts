import { InvalidRequest } from "@vibest/schema/error"
import { ConfigProvider, type Integration } from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { Config } from "../config.ts"
import { ModelsDev } from "./models-dev.ts"

export * as Provider from "./provider.ts"

export type Configured = Readonly<Record<string, ConfigProvider.Info>>

export interface Entry {
  readonly id: string
  readonly name: string
  readonly methods: ReadonlyArray<Integration.Method>
}

export interface Interface {
  readonly configured: Effect.Effect<Configured, InvalidRequest>
  readonly definitions: Effect.Effect<ReadonlyArray<Entry>>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Provider") {}

const keyMethod = (label?: string): Integration.Method =>
  label === undefined ? { type: "key" } : { type: "key", label }

export const entries = (catalog: ModelsDev.Catalog, configured: Configured): ReadonlyArray<Entry> => {
  const found = new Map<string, Entry>(
    [...catalog.values()].map(
      (provider) =>
        [
          provider.id,
          {
            id: provider.id,
            name: provider.name,
            methods:
              provider.env.length === 0 ? [keyMethod()] : [keyMethod(), { type: "env", names: [...provider.env] }],
          },
        ] as const,
    ),
  )

  for (const [id, item] of Object.entries(configured)) {
    const current = found.get(id)
    const methods = current?.methods ?? [keyMethod("Manually enter API Key")]
    found.set(id, {
      id,
      name: item.name || current?.name || id,
      methods:
        item.env === undefined
          ? methods
          : [...methods.filter((method) => method.type !== "env"), { type: "env", names: [...item.env] }],
    })
  }

  return [...found.values()].toSorted((a, b) => a.name.localeCompare(b.name))
}

export const make = Effect.gen(function* () {
  const config = yield* Config.Service
  const modelsDev = yield* ModelsDev.Service

  const configured = Effect.flatMap(config.current, (loaded) => {
    if (loaded.unreadable !== undefined)
      return Effect.fail(
        new InvalidRequest({ message: `vibest.json could not be read (${loaded.unreadable})`, field: "providers" }),
      )

    if (loaded.providersProblem !== undefined)
      return Effect.fail(new InvalidRequest({ message: loaded.providersProblem, field: "providers" }))

    return Effect.succeed(loaded.providers ?? {})
  })

  const definitions = Effect.gen(function* () {
    return entries(yield* modelsDev.catalog, (yield* config.current).providers ?? {})
  })

  return Service.of({ configured, definitions })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Config.node, ModelsDev.node],
})
