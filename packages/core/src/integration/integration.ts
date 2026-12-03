import type { InvalidRequestError } from "@vibest/schema/error"
import {
  Credential as Schemas,
  Integration,
  IntegrationNotFoundError,
  type ServiceUnavailableError,
} from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, Layer, Option } from "effect"

import { Credential } from "../provider/credential.ts"
import { Provider } from "../provider/provider.ts"

export * as Integrations from "./integration.ts"

export interface Definition {
  readonly id: string
  readonly name: string
  readonly methods: ReadonlyArray<Integration.Method>
}

type ListError = InvalidRequestError | ServiceUnavailableError

export interface Interface {
  readonly list: Effect.Effect<ReadonlyArray<Integration.Info>, ListError>
  readonly connectKey: (
    integrationID: string,
    key: string,
    label: string | undefined,
  ) => Effect.Effect<void, IntegrationNotFoundError | ListError>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Integrations") {}

const envSet = (name: string) =>
  Config.String(name).pipe(
    Config.option,
    Effect.map((value) => Option.isSome(value) && value.value.length > 0),
    Effect.orElseSucceed(() => false),
  )

const connections = (definition: Definition, saved: ReadonlyArray<Schemas.Entry>) =>
  Effect.gen(function* () {
    const stored = saved
      .filter((credential) => credential.integrationID === definition.id)
      .toSorted((a, b) => Number(b.active) - Number(a.active))

    const names = definition.methods.flatMap((method) => (method.type === "env" ? method.names : []))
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

const freeLabel = (name: string, taken: ReadonlySet<string>) =>
  Array.from({ length: taken.size + 1 }, (_, index) => (index === 0 ? name : `${name} ${index + 1}`)).find(
    (candidate) => !taken.has(candidate),
  ) ?? name

export const make = Effect.gen(function* () {
  const credentials = yield* Credential.Service
  const provider = yield* Provider.Service

  const definitions = provider.definitions

  const find = Effect.fn("Integrations.find")(function* (integrationID: string) {
    const found = (yield* definitions).find((definition) => definition.id === integrationID)

    if (found === undefined)
      return yield* new IntegrationNotFoundError({ integrationID, message: `Integration not found: ${integrationID}` })

    return found
  })

  const list = Effect.gen(function* () {
    const all = (yield* definitions).toSorted((a, b) => a.name.localeCompare(b.name))
    const saved = (yield* credentials.list).toReversed()

    return yield* Effect.forEach(all, (definition) =>
      connections(definition, saved).pipe(
        Effect.map((found): Integration.Info => ({
          id: Integration.ID.make(definition.id),
          name: definition.name,
          methods: definition.methods,
          connections: found,
        })),
      ),
    )
  })

  const connectKey = Effect.fn("Integrations.connectKey")(function* (
    integrationID: string,
    key: string,
    label: string | undefined,
  ) {
    const definition = yield* find(integrationID)

    const taken = new Set(
      (yield* credentials.list).filter((credential) => credential.integrationID === integrationID).map((c) => c.label),
    )

    yield* credentials.create({
      integrationID: Integration.ID.make(integrationID),
      label: label ?? freeLabel(definition.name, taken),
      value: { type: "key", key },
    })
  })

  return Service.of({ list, connectKey })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Credential.node, Provider.node] })
