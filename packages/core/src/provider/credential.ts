import { Layout } from "@vibest/schema/layout"
import { ConflictError, Credential as Schemas, ServiceUnavailableError } from "@vibest/schema/provider"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer, Option, Path, Result, Schema, Semaphore } from "effect"
import { Aead, SecureRandom } from "effect/crypto"
import { Base64 } from "effect/encoding"

import { PlatformNode } from "../effect/platform.ts"
import { PrivateFile } from "../effect/private-file.ts"

export * as Credential from "./credential.ts"

export const FILE = "credentials.enc"
export const KEY_FILE = "credentials.key"
export const KEY_ENV = "VIBEST_CREDENTIALS_KEY"

const AAD = new TextEncoder().encode("vibest.credentials.v1")
const NONCE_BYTES = 12
const TAG_BYTES = 16

const Envelope = Schema.Struct({
  version: Schema.Literal(1),
  algorithm: Schema.Literal("aes-256-gcm"),
  iv: Schema.String,
  ciphertext: Schema.String,
  tag: Schema.String,
})

const decodeEnvelope = Schema.decodeUnknownEffect(Schema.fromJsonString(Envelope))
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

const base64 = (text: string) =>
  Result.match(Base64.decode(text), {
    onFailure: (error) => Effect.fail(unavailable(error)),
    onSuccess: Effect.succeed,
  })

const activateIn = (entries: ReadonlyArray<Schemas.Entry>, chosen: Schemas.Entry) =>
  entries.map((entry) =>
    entry.integrationID === chosen.integrationID ? { ...entry, active: entry.id === chosen.id } : entry,
  )

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const aead = yield* Aead.Aead
  const random = yield* SecureRandom.SecureRandom
  const envKey = yield* Config.String(KEY_ENV).pipe(Config.withDefault(""), Effect.orDie)
  const file = path.join(layout.home, FILE)
  const keyFile = path.join(layout.home, KEY_FILE)
  const lock = Semaphore.makeUnsafe(1)

  const privateFile = (target: string) =>
    fs.lstat(target).pipe(
      Effect.map((info) => info.type === "File" && (info.mode & 0o077) === 0),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(true)),
      Effect.orElseSucceed(() => false),
      Effect.flatMap((ok) =>
        ok
          ? Effect.void
          : Effect.fail(unavailable({ message: `${target} is not a private regular file (0o600 required)` })),
      ),
    )

  const readOptional = (target: string) =>
    privateFile(target).pipe(
      Effect.andThen(fs.readFileString(target)),
      Effect.map(Option.some),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
      Effect.mapError(unavailable),
    )

  const keyBytes = Effect.gen(function* () {
    if (envKey.trim().length > 0) return yield* base64(envKey.trim())
    const existing = yield* readOptional(keyFile)

    if (Option.isSome(existing)) return yield* base64(existing.value.trim())
    const generated = yield* random.randomBytes(32)
    yield* PrivateFile.writePrivateAtomic(fs, path, keyFile, Base64.encode(generated)).pipe(
      Effect.mapError(unavailable),
    )

    return generated
  })

  const key = keyBytes.pipe(
    Effect.flatMap((bytes) => Aead.key(Aead.aes256Gcm, bytes).pipe(Effect.mapError(unavailable))),
  )

  const read = Effect.gen(function* () {
    const text = yield* readOptional(file)

    if (Option.isNone(text)) return []
    const envelope = yield* decodeEnvelope(text.value).pipe(Effect.mapError(unavailable))
    const nonce = yield* base64(envelope.iv)
    const sealed = new Uint8Array([...(yield* base64(envelope.ciphertext)), ...(yield* base64(envelope.tag))])

    const plaintext = yield* aead.decrypt(yield* key, sealed, { nonce, aad: AAD }).pipe(Effect.mapError(unavailable))

    return yield* decodeEntries(new TextDecoder().decode(plaintext)).pipe(Effect.mapError(unavailable))
  })

  const write = (entries: ReadonlyArray<Schemas.Entry>) =>
    Effect.gen(function* () {
      const nonce = yield* random.randomBytes(NONCE_BYTES)

      const sealed = yield* aead
        .encrypt(yield* key, new TextEncoder().encode(JSON.stringify(entries)), { nonce, aad: AAD })
        .pipe(Effect.mapError(unavailable))

      const envelope = {
        version: 1,
        algorithm: "aes-256-gcm",
        iv: Base64.encode(nonce),
        ciphertext: Base64.encode(sealed.subarray(0, sealed.length - TAG_BYTES)),
        tag: Base64.encode(sealed.subarray(sealed.length - TAG_BYTES)),
      } satisfies typeof Envelope.Type

      yield* PrivateFile.writePrivateAtomic(fs, path, file, JSON.stringify(envelope, null, 2)).pipe(
        Effect.mapError(unavailable),
      )
    })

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

export const layer = Layer.effect(Service, make).pipe(Layer.provide(Aead.layerWebCrypto))

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path, PlatformNode.secureRandom],
})
