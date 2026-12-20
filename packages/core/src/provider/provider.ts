import { diagnose, parseConfigText } from "@vibest/schema/config-file"
import { InvalidRequest, messageOf } from "@vibest/schema/error"
import { Layout } from "@vibest/schema/layout"
import { ConfigProvider, type Integration } from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Predicate } from "effect"

import { PlatformNode } from "../effect/platform.ts"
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
  readonly definitions: Effect.Effect<ReadonlyArray<Entry>, InvalidRequest>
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
  const fs = yield* FileSystem.FileSystem
  const layout = yield* Layout
  const modelsDev = yield* ModelsDev.Service

  const configured = fs.readFileString(layout.config).pipe(
    Effect.map((text) => ({ kind: "text" as const, text })),
    Effect.catchTag(
      "PlatformError",
      (error): Effect.Effect<{ kind: "missing" } | { kind: "unreadable"; message: string }> =>
        Predicate.isTagged(error.reason, "NotFound")
          ? Effect.succeed({ kind: "missing" })
          : Effect.succeed({ kind: "unreadable", message: messageOf(error) }),
    ),
    Effect.flatMap((read) => {
      if (read.kind === "missing") return Effect.succeed({})

      if (read.kind === "unreadable")
        return Effect.fail(
          new InvalidRequest({ message: `vibest.json could not be read (${read.message})`, field: "providers" }),
        )

      return Effect.try(() => parseConfigText(read.text)).pipe(
        Effect.flatMap((raw) => {
          const found = diagnose(raw)

          return found.providersProblem === undefined
            ? Effect.succeed(found.providers ?? {})
            : Effect.fail(new InvalidRequest({ message: found.providersProblem, field: "providers" }))
        }),
        Effect.mapError((issue) =>
          issue instanceof InvalidRequest
            ? issue
            : new InvalidRequest({
                message: `vibest.json could not be read (${messageOf(issue)})`,
                field: "providers",
              }),
        ),
      )
    }),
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
