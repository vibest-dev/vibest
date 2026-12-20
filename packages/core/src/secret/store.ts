import { SECRETS_KEY_ENV } from "@vibest/schema/caller-env"
import { Layout } from "@vibest/schema/layout"
import { Credential, ServiceUnavailable } from "@vibest/schema/provider"
import { Entry as SecretEntry } from "@vibest/schema/secret"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Option, Path, Ref, Schema, Semaphore } from "effect"
import { Aead } from "effect/crypto"

import { PlatformNode } from "../effect/platform.ts"
import { PrivateFile } from "../effect/private-file.ts"
import { SealedFile } from "../effect/sealed-file.ts"
import { HostEnv, hostEnvNode } from "../runtime/registry.ts"

export * as SecretStore from "./store.ts"

const AAD = "vibest.secrets.v1"

export const Document = Schema.Struct({
  credentials: Schema.Array(Credential.Entry),
  secrets: Schema.Array(SecretEntry).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
})

export type Document = typeof Document.Type

const EMPTY: Document = { credentials: [], secrets: [] }

const decodeEnvelope = Schema.decodeUnknownEffect(Schema.fromJsonString(SealedFile.Envelope))
const decodeDocument = Schema.decodeUnknownEffect(Schema.fromJsonString(Document))

export interface Interface {
  readonly read: Effect.Effect<Document, ServiceUnavailable>
  readonly snapshot: () => Document
  readonly update: <A, E>(
    change: (document: Document) => Effect.Effect<readonly [Document, A], E>,
  ) => Effect.Effect<A, E | ServiceUnavailable>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SecretStore") {}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const file = layout.secrets

  const unavailable = (cause: { readonly message: string }) =>
    new ServiceUnavailable({
      message: `Saved secrets are unavailable: ${cause.message}. Restore ${layout.secretKey} or ${SECRETS_KEY_ENV}, or remove ${file} and sign in again.`,
      service: "secrets",
    })

  const sealedFile = yield* SealedFile.make({
    dataFile: file,
    keyFile: layout.secretKey,
    keyEnv: SECRETS_KEY_ENV,
  })

  ;(yield* HostEnv).drop([SECRETS_KEY_ENV])

  const lock = Semaphore.makeUnsafe(1)
  const loaded = Ref.makeUnsafe<Document | undefined>(undefined)

  const load = Effect.gen(function* () {
    const cached = yield* Ref.get(loaded)

    if (cached !== undefined) return cached
    const text = yield* sealedFile.readPrivate(file)

    if (Option.isNone(text)) {
      yield* Ref.set(loaded, EMPTY)

      return EMPTY
    }

    const envelope = yield* decodeEnvelope(text.value).pipe(
      Effect.mapError(() => unavailable({ message: `${file} is not a secrets file` })),
    )

    const document = yield* decodeDocument(yield* sealedFile.open(envelope, AAD)).pipe(
      Effect.mapError(() => unavailable({ message: `${file} holds unreadable secrets` })),
    )

    yield* Ref.set(loaded, document)

    return document
  }).pipe(Effect.catchTag("SealedFileError", (error) => Effect.fail(unavailable(error))))

  const save = (document: Document) =>
    sealedFile.seal(JSON.stringify(document), AAD).pipe(
      Effect.flatMap((envelope) => PrivateFile.writePrivateAtomic(fs, path, file, JSON.stringify(envelope, null, 2))),
      Effect.mapError(unavailable),
      Effect.andThen(Ref.set(loaded, document)),
    )

  const update = <A, E>(change: (document: Document) => Effect.Effect<readonly [Document, A], E>) =>
    lock.withPermit(
      Effect.gen(function* () {
        const [next, result] = yield* change(yield* load)
        yield* save(next)

        return result
      }),
    )

  const read = lock.withPermit(load)
  yield* read.pipe(Effect.catch((error) => Effect.logError(error.message)))

  return Service.of({ read, snapshot: () => Ref.getUnsafe(loaded) ?? EMPTY, update })
})

export const layer = Layer.effect(Service, make).pipe(Layer.provide(Aead.layerWebCrypto))

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path, PlatformNode.secureRandom, hostEnvNode],
})
