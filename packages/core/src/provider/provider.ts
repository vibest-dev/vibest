import { InvalidRequestError } from "@vibest/schema/error"
import { Layout } from "@vibest/schema/layout"
import {
  ConfigProvider,
  Credential as Schemas,
  Integration,
  IntegrationNotFoundError,
  type ServiceUnavailableError,
} from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer, Option, Schema } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { Credential } from "./credential.ts"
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
  readonly integrations: Effect.Effect<ReadonlyArray<Integration.Info>, InvalidRequestError | ServiceUnavailableError>
  readonly connectKey: (
    integrationID: string,
    key: string,
    label: string | undefined,
  ) => Effect.Effect<void, IntegrationNotFoundError | InvalidRequestError | ServiceUnavailableError>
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
  const credentials = yield* Credential.Service
  const modelsDev = yield* ModelsDev.Service

  const configured = fs.readFileString(layout.config).pipe(
    Effect.orElseSucceed(() => "{}"),
    Effect.flatMap(decodeConfig),
    Effect.map((file) => file.providers ?? {}),
    Effect.mapError(
      (issue) => new InvalidRequestError({ message: `vibest.json providers: ${issue.message}`, field: "providers" }),
    ),
  )

  const envSet = (name: string) =>
    Config.String(name).pipe(
      Config.option,
      Effect.map((value) => Option.isSome(value) && value.value.length > 0),
      Effect.orElseSucceed(() => false),
    )

  const connections = (entry: Entry, saved: ReadonlyArray<Schemas.Entry>) =>
    Effect.gen(function* () {
      const stored = saved
        .filter((credential) => credential.integrationID === entry.id)
        .toSorted((a, b) => Number(b.active) - Number(a.active))

      const names = entry.methods.flatMap((method) => (method.type === "env" ? method.names : []))
      const env = yield* Effect.filter(names, envSet)

      return [
        ...stored.map((credential) => ({
          type: "credential" as const,
          id: credential.id,
          label: credential.label,
          method: credential.value.type,
        })),
        ...env.map((name) => ({ type: "env" as const, name })),
      ]
    })

  const integrations = Effect.gen(function* () {
    const list = entries(yield* modelsDev.catalog, yield* configured)
    const saved = (yield* credentials.list).toReversed()

    return yield* Effect.forEach(list, (entry) =>
      connections(entry, saved).pipe(
        Effect.map((found): Integration.Info => ({
          id: Integration.ID.make(entry.id),
          name: entry.name,
          methods: entry.methods,
          connections: found,
        })),
      ),
    )
  })

  const connectKey = Effect.fn("Provider.connectKey")(function* (
    integrationID: string,
    key: string,
    label: string | undefined,
  ) {
    const entry = entries(yield* modelsDev.catalog, yield* configured).find((item) => item.id === integrationID)

    if (entry === undefined)
      return yield* new IntegrationNotFoundError({ integrationID, message: `Integration not found: ${integrationID}` })

    const labels = new Set(
      (yield* credentials.list).filter((credential) => credential.integrationID === integrationID).map((c) => c.label),
    )

    const chosen =
      label ??
      Array.from({ length: labels.size + 1 }, (_, index) =>
        index === 0 ? entry.name : `${entry.name} ${index + 1}`,
      ).find((candidate) => !labels.has(candidate)) ??
      entry.name

    yield* credentials
      .create({
        integrationID: Integration.ID.make(integrationID),
        label: chosen,
        value: { type: "key", key },
      })
      .pipe(Effect.catchTag("ConflictError", Effect.die))
  })

  return Service.of({ configured, integrations, connectKey })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path, Credential.node, ModelsDev.node],
})
