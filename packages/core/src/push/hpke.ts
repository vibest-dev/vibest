import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Schema } from "effect"
import { Aead, type CryptoError, KeyAgreement, Mac, SecureRandom } from "effect/crypto"

import { PlatformNode } from "../effect/platform.ts"

export * as Hpke from "./hpke.ts"

export const ENC_BYTES = 32
export const TAG_BYTES = 16

const KEY_BYTES = 32
const NONCE_BYTES = 12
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

export class HpkeFailed extends Schema.TaggedError<HpkeFailed>()("HpkeFailed", {
  message: Schema.String,
}) {}

const failed = (error: CryptoError.CryptoError) => new HpkeFailed({ message: error.message })

export interface Interface {
  readonly seal: (
    recipientPublicKey: Uint8Array,
    plaintext: Uint8Array,
    info?: Uint8Array,
    aad?: Uint8Array,
  ) => Effect.Effect<{ readonly enc: Uint8Array; readonly ciphertext: Uint8Array }, HpkeFailed>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/Hpke") {}

export const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom
  const keyAgreement = yield* KeyAgreement.KeyAgreement
  const mac = yield* Mac.Mac
  const aead = yield* Aead.Aead

  const extract = (salt: Uint8Array, ikm: Uint8Array) =>
    Mac.key(Mac.hmacSha256, salt.length === 0 ? ZERO_SALT : salt).pipe(Effect.flatMap((key) => mac.sign(key, ikm)))

  const expand = (prk: Uint8Array, info: Uint8Array, length: number) =>
    Mac.key(Mac.hmacSha256, prk).pipe(
      Effect.flatMap((key) => mac.sign(key, concat(info, Uint8Array.of(1)))),
      Effect.map((block) => block.subarray(0, length)),
    )

  const labeledExtract = (suiteId: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array) =>
    extract(salt, concat(HPKE_V1, suiteId, encoder.encode(label), ikm))

  const labeledExpand = (suiteId: Uint8Array, prk: Uint8Array, label: string, info: Uint8Array, length: number) =>
    expand(prk, concat(u16be(length), HPKE_V1, suiteId, encoder.encode(label), info), length)

  const seal = Effect.fn("Hpke.seal")(function* (
    recipientPublicKey: Uint8Array,
    plaintext: Uint8Array,
    info: Uint8Array = EMPTY,
    aad: Uint8Array = EMPTY,
  ) {
    const ikm = yield* random.randomBytes(KEY_BYTES)
    const dkpPrk = yield* labeledExtract(KEM_SUITE_ID, EMPTY, "dkp_prk", ikm)
    const secretBytes = yield* labeledExpand(KEM_SUITE_ID, dkpPrk, "sk", EMPTY, KEY_BYTES)
    const ephemeralPrivate = yield* KeyAgreement.privateKey(KeyAgreement.x25519, secretBytes)
    const enc = yield* KeyAgreement.toBytes(yield* keyAgreement.publicKeyOf(ephemeralPrivate))
    const peer = yield* KeyAgreement.publicKey(KeyAgreement.x25519, recipientPublicKey)
    const dh = yield* keyAgreement.deriveSharedSecret(ephemeralPrivate, peer)
    const eaePrk = yield* labeledExtract(KEM_SUITE_ID, EMPTY, "eae_prk", dh)

    const sharedSecret = yield* labeledExpand(
      KEM_SUITE_ID,
      eaePrk,
      "shared_secret",
      concat(enc, recipientPublicKey),
      KEY_BYTES,
    )

    const pskIdHash = yield* labeledExtract(HPKE_SUITE_ID, EMPTY, "psk_id_hash", EMPTY)
    const infoHash = yield* labeledExtract(HPKE_SUITE_ID, EMPTY, "info_hash", info)
    const keyScheduleContext = concat(Uint8Array.of(MODE_BASE), pskIdHash, infoHash)
    const secret = yield* labeledExtract(HPKE_SUITE_ID, sharedSecret, "secret", EMPTY)
    const key = yield* labeledExpand(HPKE_SUITE_ID, secret, "key", keyScheduleContext, KEY_BYTES)
    const nonce = yield* labeledExpand(HPKE_SUITE_ID, secret, "base_nonce", keyScheduleContext, NONCE_BYTES)
    const aeadKey = yield* Aead.key(Aead.aes256Gcm, key)
    const ciphertext = yield* aead.encrypt(aeadKey, plaintext, { nonce, aad })

    return { enc, ciphertext }
  }, Effect.mapError(failed))

  return Service.of({ seal })
})

export const layer = Layer.effect(Service, make).pipe(
  Layer.provide(Layer.mergeAll(KeyAgreement.layerWebCrypto, Mac.layerWebCrypto, Aead.layerWebCrypto)),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [PlatformNode.secureRandom],
})
