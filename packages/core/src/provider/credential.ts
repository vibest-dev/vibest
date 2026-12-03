import { Layout } from "@vibest/schema/layout"
import { ConflictError, Credential as Schemas, ServiceUnavailableError } from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Option, Path, Schema, Semaphore } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { PrivateFile } from "../effect/private-file.ts"
import { SealedFile } from "../effect/sealed-file.ts"

export * as Credential from "./credential.ts"

export const FILE = "credentials.enc"
export const KEY_FILE = "credentials.key"
export const KEY_ENV = "VIBEST_CREDENTIALS_KEY"

const AAD = "vibest.credentials.v1"

const decodeEnvelope = Schema.decodeUnknownEffect(Schema.fromJsonString(SealedFile.Envelope))
const decodeEntries = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schemas.Entry)))

export interface Interface {
  readonly list: Effect.Effect<ReadonlyArray<Schemas.Entry>, ServiceUnavailableError>
  readonly create: (input: Schemas.CreateInput) => Effect.Effect<Schemas.Entry, ConflictError | ServiceUnavailableError>
  readonly activate: (id: Schemas.ID) => Effect.Effect<void, ServiceUnavailableError>
  readonly remove: (id: Schemas.ID) => Effect.Effect<void, ServiceUnavailableError>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Credential") {}

const unavailable = (cause: { readonly message: string }) =>
  new ServiceUnavailableError({
    message: `Saved credentials are unavailable: ${cause.message}`,
    service: "credentials",
  })

const activateIn = (entries: ReadonlyArray<Schemas.Entry>, chosen: Schemas.Entry) =>
  entries.map((entry) =>
    entry.integrationID === chosen.integrationID ? { ...entry, active: entry.id === chosen.id } : entry,
  )

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const file = path.join(layout.home, FILE)

  const sealedFile = yield* SealedFile.make({
    dataFile: file,
    keyFile: path.join(layout.home, KEY_FILE),
    keyEnv: KEY_ENV,
  })

  const lock = Semaphore.makeUnsafe(1)

  const read = Effect.gen(function* () {
    const text = yield* sealedFile.readPrivate(file)

    if (Option.isNone(text)) return []

    const envelope = yield* decodeEnvelope(text.value).pipe(
      Effect.mapError(() => unavailable({ message: `${file} is not a credentials file` })),
    )

    return yield* decodeEntries(yield* sealedFile.open(envelope, AAD)).pipe(
      Effect.mapError(() => unavailable({ message: `${file} holds unreadable credentials` })),
    )
  }).pipe(Effect.catchTag("SealedFileError", (error) => Effect.fail(unavailable(error))))

  const write = (entries: ReadonlyArray<Schemas.Entry>) =>
    sealedFile.seal(JSON.stringify(entries), AAD).pipe(
      Effect.flatMap((envelope) => PrivateFile.writePrivateAtomic(fs, path, file, JSON.stringify(envelope, null, 2))),
      Effect.mapError(unavailable),
    )

  const update = <A, E>(
    change: (entries: ReadonlyArray<Schemas.Entry>) => Effect.Effect<readonly [ReadonlyArray<Schemas.Entry>, A], E>,
  ) =>
    lock.withPermit(
      Effect.gen(function* () {
        const [next, result] = yield* change(yield* read)
        yield* write(next)

        return result
      }),
    )

  const create = Effect.fn("Credential.create")(function* (input: Schemas.CreateInput) {
    return yield* update((entries) => {
      const id = input.id ?? Schemas.ID.create()

      if (entries.some((entry) => entry.id === id))
        return Effect.fail(new ConflictError({ message: `Credential already exists: ${id}`, resource: "credential" }))
      const activate = input.activate !== false || !entries.some((entry) => entry.integrationID === input.integrationID)

      const created: Schemas.Entry = {
        id,
        integrationID: input.integrationID,
        label: input.label ?? "default",
        active: activate,
        value: input.value,
      }

      const next = activate ? activateIn([...entries, created], created) : [...entries, created]

      return Effect.succeed([next, created] as const)
    })
  })

  const activate = Effect.fn("Credential.activate")(function* (id: Schemas.ID) {
    yield* update((entries) => {
      const chosen = entries.find((entry) => entry.id === id)

      return Effect.succeed([chosen === undefined ? entries : activateIn(entries, chosen), undefined] as const)
    })
  })

  const remove = Effect.fn("Credential.remove")(function* (id: Schemas.ID) {
    yield* update((entries) => {
      const removed = entries.find((entry) => entry.id === id)
      const rest = entries.filter((entry) => entry.id !== id)

      const replacement = removed?.active
        ? rest.findLast((entry) => entry.integrationID === removed.integrationID)
        : undefined

      return Effect.succeed([replacement === undefined ? rest : activateIn(rest, replacement), undefined] as const)
    })
  })

  return Service.of({ list: lock.withPermit(read), create, activate, remove })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path],
})
