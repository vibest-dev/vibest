import { Credential as Schemas, type ServiceUnavailableError } from "@vibest/schema/provider"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Effect, Exit, Layer, Option } from "effect"

import { SecretStore } from "../secret/store.ts"

export * as Credential from "./credential.ts"

export type CreateInput = Pick<Schemas.Entry, "integrationID" | "label" | "value">

export interface RefreshOptions<E> {
  readonly stale: (value: Schemas.OAuth) => boolean
  readonly refresh: (value: Schemas.OAuth) => Effect.Effect<Schemas.OAuth, E>
  readonly rejected: (error: E) => boolean
}

export interface Interface {
  readonly list: Effect.Effect<ReadonlyArray<Schemas.Entry>, ServiceUnavailableError>
  readonly get: (id: Schemas.ID) => Effect.Effect<Schemas.Entry | undefined, ServiceUnavailableError>
  readonly create: (input: CreateInput) => Effect.Effect<Schemas.Entry, ServiceUnavailableError>
  readonly activate: (id: Schemas.ID) => Effect.Effect<void, ServiceUnavailableError>
  readonly remove: (id: Schemas.ID) => Effect.Effect<void, ServiceUnavailableError>
  readonly refresh: <E>(
    id: Schemas.ID,
    options: RefreshOptions<E>,
  ) => Effect.Effect<Schemas.Entry | undefined, E | ServiceUnavailableError>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Credential") {}

const activateIn = (entries: ReadonlyArray<Schemas.Entry>, chosen: Schemas.Entry) =>
  entries.map((entry) =>
    entry.integrationID === chosen.integrationID ? { ...entry, active: entry.id === chosen.id } : entry,
  )

export const make = Effect.gen(function* () {
  const store = yield* SecretStore.Service

  const change = <A>(edit: (entries: ReadonlyArray<Schemas.Entry>) => readonly [ReadonlyArray<Schemas.Entry>, A]) =>
    store.update((document) => {
      const [credentials, result] = edit(document.credentials)

      return Effect.succeed([{ ...document, credentials }, result] as const)
    })

  const list = store.read.pipe(Effect.map((document) => document.credentials))

  const get = (id: Schemas.ID) => list.pipe(Effect.map((entries) => entries.find((entry) => entry.id === id)))

  const create = Effect.fn("Credential.create")(function* (input: CreateInput) {
    return yield* change((entries) => {
      const created: Schemas.Entry = { ...input, id: Schemas.ID.create(), active: true }

      return [activateIn([...entries, created], created), created] as const
    })
  })

  const activate = Effect.fn("Credential.activate")(function* (id: Schemas.ID) {
    yield* change((entries) => {
      const chosen = entries.find((entry) => entry.id === id)

      return [chosen === undefined ? entries : activateIn(entries, chosen), undefined] as const
    })
  })

  const remove = Effect.fn("Credential.remove")(function* (id: Schemas.ID) {
    yield* change((entries) => {
      const removed = entries.find((entry) => entry.id === id)
      const rest = entries.filter((entry) => entry.id !== id)

      const replacement = removed?.active
        ? rest.findLast((entry) => entry.integrationID === removed.integrationID)
        : undefined

      return [replacement === undefined ? rest : activateIn(rest, replacement), undefined] as const
    })
  })

  const refreshing = KeyedMutex.makeUnsafe<Schemas.ID>()

  const replaceValue = (id: Schemas.ID, value: Schemas.OAuth) =>
    change((entries) => {
      const next = entries.map((entry) => (entry.id === id ? { ...entry, value } : entry))

      return [next, next.find((entry) => entry.id === id)] as const
    })

  const refresh = <E>(id: Schemas.ID, options: RefreshOptions<E>) =>
    refreshing.withLock(id)(
      Effect.gen(function* () {
        const current = yield* get(id)

        if (current?.value.type !== "oauth" || !options.stale(current.value)) return current
        const exit = yield* Effect.exit(options.refresh(current.value))

        if (Exit.isSuccess(exit)) return yield* replaceValue(id, exit.value)

        const failure = Cause.findErrorOption(exit.cause)

        if (Option.isSome(failure) && options.rejected(failure.value)) yield* remove(id)

        return yield* Effect.failCause(exit.cause)
      }),
    )

  return Service.of({ list, get, create, activate, remove, refresh })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [SecretStore.node] })
