import type { ServiceUnavailableError } from "@vibest/schema/provider"
import { type Entry, type Info, SecretNotFoundError } from "@vibest/schema/secret"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer } from "effect"

import { Credential } from "../provider/credential.ts"
import { SecretStore } from "./store.ts"

export * as Secret from "./secret.ts"

export const AUTH_PREFIX = "auth/"

export interface SetInput {
  readonly name: Entry["name"]
  readonly value: string
  readonly description: string | undefined
}

export interface Interface {
  readonly list: Effect.Effect<ReadonlyArray<Info>, ServiceUnavailableError>
  readonly reveal: (name: string) => Effect.Effect<string, SecretNotFoundError | ServiceUnavailableError>
  readonly set: (input: SetInput) => Effect.Effect<void, ServiceUnavailableError>
  readonly remove: (name: string) => Effect.Effect<void, SecretNotFoundError | ServiceUnavailableError>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Secret") {}

const notFound = (name: string) => new SecretNotFoundError({ name, message: `Secret not found: ${name}` })

export const make = Effect.gen(function* () {
  const store = yield* SecretStore.Service
  const credentials = yield* Credential.Service

  const activeKeys = credentials.list.pipe(
    Effect.map((entries) =>
      entries.flatMap((entry) =>
        entry.active && entry.value.type === "key"
          ? [{ name: `${AUTH_PREFIX}${entry.integrationID}`, description: entry.label, value: entry.value.key }]
          : [],
      ),
    ),
  )

  const list = Effect.gen(function* () {
    const { secrets } = yield* store.read
    const keys = yield* activeKeys

    return [
      ...secrets.map(({ name, description, updatedAt }) => ({ name, description, updatedAt })),
      ...keys.map(({ name, description }) => ({ name, description })),
    ]
  })

  const reveal = Effect.fn("Secret.reveal")(function* (name: string) {
    const stored = name.startsWith(AUTH_PREFIX) ? yield* activeKeys : (yield* store.read).secrets
    const found = stored.find((entry) => entry.name === name)

    if (found === undefined) return yield* notFound(name)

    return found.value
  })

  const set = Effect.fn("Secret.set")(function* (input: SetInput) {
    const updatedAt = yield* Clock.currentTimeMillis

    yield* store.update((document) => {
      const previous = document.secrets.find((entry) => entry.name === input.name)
      const description = input.description ?? previous?.description
      const entry: Entry = { name: input.name, value: input.value, description, updatedAt }
      const secrets = [...document.secrets.filter((existing) => existing.name !== input.name), entry]

      return Effect.succeed([{ ...document, secrets }, undefined] as const)
    })
  })

  const remove = Effect.fn("Secret.remove")(function* (name: string) {
    yield* store.update((document) =>
      document.secrets.some((entry) => entry.name === name)
        ? Effect.succeed([
            { ...document, secrets: document.secrets.filter((entry) => entry.name !== name) },
            undefined,
          ] as const)
        : Effect.fail(notFound(name)),
    )
  })

  return Service.of({ list, reveal, set, remove })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [SecretStore.node, Credential.node] })
