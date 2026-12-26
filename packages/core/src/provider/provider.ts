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

export const keyVariables = (
  id: string,
  item: ConfigProvider.Info | undefined,
  catalog: ModelsDev.Catalog,
): ReadonlyArray<string> =>
  (item?.env ?? catalog.get(item?.canonical ?? id)?.env ?? []).filter((name) => name !== ModelsDev.CREDENTIALS_FILE)

export const entries = (catalog: ModelsDev.Catalog, configured: Configured): ReadonlyArray<Entry> =>
  [...new Set([...catalog.keys(), ...Object.keys(configured)])]
    .map((id): Entry => {
      const item = configured[id]
      const known = catalog.get(id)
      const key = keyMethod(known === undefined ? "Manually enter API Key" : undefined)
      const names = keyVariables(id, item, catalog)

      return {
        id,
        name: item?.name || known?.name || id,
        methods: names.length === 0 ? [key] : [key, { type: "env", names: [...names] }],
      }
    })
    .toSorted((a, b) => a.name.localeCompare(b.name))

const EMPTY_CONFIGURED: Configured = {}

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

    return Effect.succeed(loaded.providers ?? EMPTY_CONFIGURED)
  })

  let cachedCatalog: ModelsDev.Catalog | undefined
  let cachedConfigured: Configured | undefined
  let cachedEntries: ReadonlyArray<Entry> | undefined

  const definitions = Effect.gen(function* () {
    const catalog = yield* modelsDev.catalog
    const currentConfigured = (yield* config.current).providers ?? EMPTY_CONFIGURED

    if (catalog === cachedCatalog && currentConfigured === cachedConfigured && cachedEntries !== undefined) {
      return cachedEntries
    }

    const next = entries(catalog, currentConfigured)
    cachedCatalog = catalog
    cachedConfigured = currentConfigured
    cachedEntries = next

    return next
  })

  return Service.of({ configured, definitions })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Config.node, ModelsDev.node],
})
