import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Schema } from "effect"
import { Aead, type CryptoError, KeyAgreement, Mac } from "effect/crypto"

import { PlatformNode } from "../effect/platform.ts"

export * as Hpke from "./hpke.ts"

export const ENC_BYTES = 32
export const KEY_BYTES = 32
export const NONCE_BYTES = 12
export const TAG_BYTES = 16

const HASH_BYTES = 32
const MODE_BASE = 0x00
const KEM_X25519_SHA256 = 0x0020
const KDF_HKDF_SHA256 = 0x0001
const AEAD_AES_256_GCM = 0x0002
const EMPTY = new Uint8Array(0)
const ZERO_SALT = new Uint8Array(HASH_BYTES)
const encoder = new TextEncoder()

const u16be = (value: number) => Uint8Array.of((value >> 8) & 0xff, value & 0xff)

const concat = (...parts: ReadonlyArray<Uint8Array>) => {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0

  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }

  return out
}

const HPKE_V1 = encoder.encode("HPKE-v1")
const KEM_SUITE_ID = concat(encoder.encode("KEM"), u16be(KEM_X25519_SHA256))

const HPKE_SUITE_ID = concat(
  encoder.encode("HPKE"),
  u16be(KEM_X25519_SHA256),
  u16be(KDF_HKDF_SHA256),
  u16be(AEAD_AES_256_GCM),
)

const nonceFor = (baseNonce: Uint8Array, seq: number) => {
  const nonce = new Uint8Array(baseNonce)
  let remaining = seq

  for (let index = nonce.length - 1; index >= 0 && remaining > 0; index--) {
    nonce[index] = nonce[index]! ^ (remaining & 0xff)
    remaining = Math.floor(remaining / 256)
  }

  return nonce
}

export class HpkeFailed extends Schema.TaggedError<HpkeFailed>()("HpkeFailed", {
  message: Schema.String,
}) {}

const failed = (error: CryptoError.CryptoError) => new HpkeFailed({ message: error.message })

export interface DerivedKeyPair {
  readonly privateKey: Uint8Array
  readonly publicKey: Uint8Array
}

export interface SenderContext {
  readonly enc: Uint8Array
  readonly sharedSecret: Uint8Array
  readonly keyScheduleContext: Uint8Array
  readonly secret: Uint8Array
  readonly key: Uint8Array
  readonly baseNonce: Uint8Array
  readonly exporterSecret: Uint8Array
  readonly seal: (plaintext: Uint8Array, aad?: Uint8Array, seq?: number) => Effect.Effect<Uint8Array, HpkeFailed>
}

export interface RecipientContext {
  readonly sharedSecret: Uint8Array
  readonly keyScheduleContext: Uint8Array
  readonly secret: Uint8Array
  readonly key: Uint8Array
  readonly baseNonce: Uint8Array
  readonly exporterSecret: Uint8Array
  readonly open: (ciphertext: Uint8Array, aad?: Uint8Array, seq?: number) => Effect.Effect<Uint8Array, HpkeFailed>
}

export interface SealInput {
  readonly recipientPublicKey: Uint8Array
  readonly plaintext: Uint8Array
  readonly info?: Uint8Array | undefined
  readonly aad?: Uint8Array | undefined
  readonly ephemeralIkm?: Uint8Array | undefined
}

export interface OpenInput {
  readonly recipientPrivateKey: Uint8Array
  readonly enc: Uint8Array
  readonly ciphertext: Uint8Array
  readonly info?: Uint8Array | undefined
  readonly aad?: Uint8Array | undefined
}

export interface Interface {
  readonly deriveKeyPair: (ikm: Uint8Array) => Effect.Effect<DerivedKeyPair, HpkeFailed>
  readonly setupSender: (
    recipientPublicKey: Uint8Array,
    info?: Uint8Array,
    ephemeralIkm?: Uint8Array,
  ) => Effect.Effect<SenderContext, HpkeFailed>
  readonly setupRecipient: (
    enc: Uint8Array,
    recipientPrivateKey: Uint8Array,
    info?: Uint8Array,
  ) => Effect.Effect<RecipientContext, HpkeFailed>
  readonly sealBase: (
    input: SealInput,
  ) => Effect.Effect<{ readonly enc: Uint8Array; readonly ciphertext: Uint8Array }, HpkeFailed>
  readonly openBase: (input: OpenInput) => Effect.Effect<Uint8Array, HpkeFailed>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Hpke") {}

export const make = Effect.gen(function* () {
  const keyAgreement = yield* KeyAgreement.KeyAgreement
  const mac = yield* Mac.Mac
  const aead = yield* Aead.Aead

  const extract = (salt: Uint8Array, ikm: Uint8Array) =>
    Mac.key(Mac.hmacSha256, salt.length === 0 ? ZERO_SALT : salt).pipe(Effect.flatMap((key) => mac.sign(key, ikm)))

  const expand = (prk: Uint8Array, info: Uint8Array, length: number) =>
    Effect.gen(function* () {
      const key = yield* Mac.key(Mac.hmacSha256, prk)
      const out = new Uint8Array(length)
      let previous: Uint8Array = EMPTY
      let offset = 0
      let counter = 1

      while (offset < length) {
        previous = yield* mac.sign(key, concat(previous, info, Uint8Array.of(counter)))
        const take = Math.min(previous.length, length - offset)
        out.set(previous.subarray(0, take), offset)
        offset += take
        counter++
      }

      return out
    })

  const labeledExtract = (suiteId: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array) =>
    extract(salt, concat(HPKE_V1, suiteId, encoder.encode(label), ikm))

  const labeledExpand = (suiteId: Uint8Array, prk: Uint8Array, label: string, info: Uint8Array, length: number) =>
    expand(prk, concat(u16be(length), HPKE_V1, suiteId, encoder.encode(label), info), length)

  const deriveKeyPairRaw = (ikm: Uint8Array) =>
    Effect.gen(function* () {
      const dkpPrk = yield* labeledExtract(KEM_SUITE_ID, EMPTY, "dkp_prk", ikm)
      const secretBytes = yield* labeledExpand(KEM_SUITE_ID, dkpPrk, "sk", EMPTY, KEY_BYTES)
      const privateKey = yield* KeyAgreement.privateKey(KeyAgreement.x25519, secretBytes)
      const publicKey = yield* keyAgreement.publicKeyOf(privateKey)
      const publicBytes = yield* KeyAgreement.toBytes(publicKey)

      return { privateKey: secretBytes, publicKey: publicBytes }
    })

  const deriveKeyPair = Effect.fn("Hpke.deriveKeyPair")(deriveKeyPairRaw, Effect.mapError(failed))

  const extractAndExpand = (dh: Uint8Array, kemContext: Uint8Array) =>
    labeledExtract(KEM_SUITE_ID, EMPTY, "eae_prk", dh).pipe(
      Effect.flatMap((prk) => labeledExpand(KEM_SUITE_ID, prk, "shared_secret", kemContext, KEY_BYTES)),
    )

  const keyScheduleBase = (sharedSecret: Uint8Array, info: Uint8Array) =>
    Effect.gen(function* () {
      const pskIdHash = yield* labeledExtract(HPKE_SUITE_ID, EMPTY, "psk_id_hash", EMPTY)
      const infoHash = yield* labeledExtract(HPKE_SUITE_ID, EMPTY, "info_hash", info)
      const keyScheduleContext = concat(Uint8Array.of(MODE_BASE), pskIdHash, infoHash)
      const secret = yield* labeledExtract(HPKE_SUITE_ID, sharedSecret, "secret", EMPTY)
      const key = yield* labeledExpand(HPKE_SUITE_ID, secret, "key", keyScheduleContext, KEY_BYTES)
      const baseNonce = yield* labeledExpand(HPKE_SUITE_ID, secret, "base_nonce", keyScheduleContext, NONCE_BYTES)
      const exporterSecret = yield* labeledExpand(HPKE_SUITE_ID, secret, "exp", keyScheduleContext, HASH_BYTES)
      const aeadKey = yield* Aead.key(Aead.aes256Gcm, key)

      return { keyScheduleContext, secret, key, baseNonce, exporterSecret, aeadKey }
    })

  const setupSender = Effect.fn("Hpke.setupSender")(function* (
    recipientPublicKey: Uint8Array,
    info: Uint8Array = EMPTY,
    ephemeralIkm?: Uint8Array,
  ) {
    const ephemeral =
      ephemeralIkm === undefined
        ? yield* Effect.gen(function* () {
            const pair = yield* keyAgreement.generateKeyPair(KeyAgreement.x25519)

            return { privateKey: pair.privateKey, enc: yield* KeyAgreement.toBytes(pair.publicKey) }
          })
        : yield* Effect.gen(function* () {
            const derived = yield* deriveKeyPairRaw(ephemeralIkm)

            return {
              privateKey: yield* KeyAgreement.privateKey(KeyAgreement.x25519, derived.privateKey),
              enc: derived.publicKey,
            }
          })

    const peer = yield* KeyAgreement.publicKey(KeyAgreement.x25519, recipientPublicKey)
    const dh = yield* keyAgreement.deriveSharedSecret(ephemeral.privateKey, peer)
    const sharedSecret = yield* extractAndExpand(dh, concat(ephemeral.enc, recipientPublicKey))
    const { aeadKey, ...schedule } = yield* keyScheduleBase(sharedSecret, info)

    const seal = (plaintext: Uint8Array, aad: Uint8Array = EMPTY, seq = 0) =>
      aead.encrypt(aeadKey, plaintext, { nonce: nonceFor(schedule.baseNonce, seq), aad }).pipe(Effect.mapError(failed))

    return { enc: ephemeral.enc, sharedSecret, ...schedule, seal } satisfies SenderContext
  }, Effect.mapError(failed))

  const setupRecipient = Effect.fn("Hpke.setupRecipient")(function* (
    enc: Uint8Array,
    recipientPrivateKey: Uint8Array,
    info: Uint8Array = EMPTY,
  ) {
    const privateKey = yield* KeyAgreement.privateKey(KeyAgreement.x25519, recipientPrivateKey)
    const publicKey = yield* keyAgreement.publicKeyOf(privateKey)
    const publicBytes = yield* KeyAgreement.toBytes(publicKey)
    const peer = yield* KeyAgreement.publicKey(KeyAgreement.x25519, enc)
    const dh = yield* keyAgreement.deriveSharedSecret(privateKey, peer)
    const sharedSecret = yield* extractAndExpand(dh, concat(enc, publicBytes))
    const { aeadKey, ...schedule } = yield* keyScheduleBase(sharedSecret, info)

    const open = (ciphertext: Uint8Array, aad: Uint8Array = EMPTY, seq = 0) =>
      aead.decrypt(aeadKey, ciphertext, { nonce: nonceFor(schedule.baseNonce, seq), aad }).pipe(Effect.mapError(failed))

    return { sharedSecret, ...schedule, open } satisfies RecipientContext
  }, Effect.mapError(failed))

  const sealBase = Effect.fn("Hpke.sealBase")(function* (input: SealInput) {
    const sender = yield* setupSender(input.recipientPublicKey, input.info, input.ephemeralIkm)
    const ciphertext = yield* sender.seal(input.plaintext, input.aad)

    return { enc: sender.enc, ciphertext }
  })

  const openBase = Effect.fn("Hpke.openBase")(function* (input: OpenInput) {
    const recipient = yield* setupRecipient(input.enc, input.recipientPrivateKey, input.info)

    return yield* recipient.open(input.ciphertext, input.aad)
  })

  return Service.of({ deriveKeyPair, setupSender, setupRecipient, sealBase, openBase })
})

export const layer = Layer.effect(Service, make).pipe(
  Layer.provide(Layer.mergeAll(KeyAgreement.layerWebCrypto, Mac.layerWebCrypto, Aead.layerWebCrypto)),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.secureRandom],
})
