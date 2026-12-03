import { InvalidRequestError } from "@vibest/schema/error"
import { Layout } from "@vibest/schema/layout"
import { ConfigProvider, type Integration } from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Schema } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { ModelsDev } from "./models-dev.ts"

export * as Provider from "./provider.ts"

const ConfigFile = Schema.Struct({ providers: Schema.optional(Schema.Record(Schema.String, ConfigProvider.Info)) })
const decodeConfig = Schema.decodeUnknownEffect(Schema.fromJsonString(ConfigFile))

export type Configured = Readonly<Record<string, ConfigProvider.Info>>

export interface Entry {
  readonly id: string
  readonly name: string
  readonly methods: ReadonlyArray<Integration.Method>
}

export interface Interface {
  readonly configured: Effect.Effect<Configured, InvalidRequestError>
  readonly definitions: Effect.Effect<ReadonlyArray<Entry>, InvalidRequestError>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Provider") {}

const keyMethod = (label?: string): Integration.Method =>
  label === undefined ? { type: "key" } : { type: "key", label }

export const entries = (catalog: ModelsDev.Catalog, configured: Configured): ReadonlyArray<Entry> => {
  const found = new Map<string, Entry>(
    [...catalog.values()].flatMap((provider) =>
      provider.env.length === 0
        ? []
        : [
            [
              provider.id,
              {
                id: provider.id,
                name: provider.name,
                methods: [keyMethod(), { type: "env", names: [...provider.env] }],
              },
            ] as const,
          ],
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
  const fs = yield* FileSystem.FileSystem
  const layout = yield* Layout
  const modelsDev = yield* ModelsDev.Service

  const configured = fs.readFileString(layout.config).pipe(
    Effect.orElseSucceed(() => "{}"),
    Effect.flatMap(decodeConfig),
    Effect.map((file) => file.providers ?? {}),
    Effect.mapError(
      (issue) => new InvalidRequestError({ message: `vibest.json providers: ${issue.message}`, field: "providers" }),
    ),
  )

  const definitions = Effect.gen(function* () {
    return entries(yield* modelsDev.catalog, yield* configured)
  })

  return Service.of({ configured, definitions })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path, ModelsDev.node],
})
