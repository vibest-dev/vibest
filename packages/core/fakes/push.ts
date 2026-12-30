import { Effect, Layer, Result, Schema } from "effect"
import { Aead, KeyAgreement, Mac, SecureRandom } from "effect/crypto"
import { Base64 } from "effect/encoding"

import { Hpke } from "../src/push/hpke.ts"
import { PUSH_INFO, PUSH_PLAINTEXT_BYTES, PUSH_SEALED_BYTES, PushPayload, PushSealFailed } from "../src/push/seal.ts"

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
const decoder = new TextDecoder()
const INFO_BYTES = encoder.encode(PUSH_INFO)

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

const cryptoLayer = Layer.mergeAll(KeyAgreement.layerWebCrypto, Mac.layerWebCrypto, Aead.layerWebCrypto).pipe(
  Layer.provide(SecureRandom.layerWebCrypto),
)

const decodePayloadJson = Schema.decodeUnknownEffect(Schema.fromJsonString(PushPayload))

const labeledExtract = (
  mac: Mac.Mac["Service"],
  suiteId: Uint8Array,
  salt: Uint8Array,
  label: string,
  ikm: Uint8Array,
) =>
  Mac.key(Mac.hmacSha256, salt.length === 0 ? ZERO_SALT : salt).pipe(
    Effect.flatMap((key) => mac.sign(key, concat(HPKE_V1, suiteId, encoder.encode(label), ikm))),
  )

const labeledExpand = (
  mac: Mac.Mac["Service"],
  suiteId: Uint8Array,
  prk: Uint8Array,
  label: string,
  info: Uint8Array,
  length: number,
) =>
  Mac.key(Mac.hmacSha256, prk).pipe(
    Effect.flatMap((key) =>
      mac.sign(key, concat(u16be(length), HPKE_V1, suiteId, encoder.encode(label), info, Uint8Array.of(1))),
    ),
    Effect.map((block) => block.subarray(0, length)),
  )

export const derivePushKeyPair = (ikm: Uint8Array) =>
  Effect.gen(function* () {
    const keyAgreement = yield* KeyAgreement.KeyAgreement
    const mac = yield* Mac.Mac
    const dkpPrk = yield* labeledExtract(mac, KEM_SUITE_ID, EMPTY, "dkp_prk", ikm)
    const privateKey = yield* labeledExpand(mac, KEM_SUITE_ID, dkpPrk, "sk", EMPTY, KEY_BYTES)
    const key = yield* KeyAgreement.privateKey(KeyAgreement.x25519, privateKey)
    const publicKey = yield* KeyAgreement.toBytes(yield* keyAgreement.publicKeyOf(key))

    return { privateKey, publicKey }
  }).pipe(Effect.provide(cryptoLayer), Effect.orDie)

export const openHpkeBase = (input: {
  readonly recipientPrivateKey: Uint8Array
  readonly enc: Uint8Array
  readonly ciphertext: Uint8Array
  readonly info?: Uint8Array | undefined
  readonly aad?: Uint8Array | undefined
}) =>
  Effect.gen(function* () {
    const keyAgreement = yield* KeyAgreement.KeyAgreement
    const mac = yield* Mac.Mac
    const aead = yield* Aead.Aead
    const privateKey = yield* KeyAgreement.privateKey(KeyAgreement.x25519, input.recipientPrivateKey)
    const publicBytes = yield* KeyAgreement.toBytes(yield* keyAgreement.publicKeyOf(privateKey))
    const peer = yield* KeyAgreement.publicKey(KeyAgreement.x25519, input.enc)
    const dh = yield* keyAgreement.deriveSharedSecret(privateKey, peer)
    const eaePrk = yield* labeledExtract(mac, KEM_SUITE_ID, EMPTY, "eae_prk", dh)

    const sharedSecret = yield* labeledExpand(
      mac,
      KEM_SUITE_ID,
      eaePrk,
      "shared_secret",
      concat(input.enc, publicBytes),
      KEY_BYTES,
    )

    const pskIdHash = yield* labeledExtract(mac, HPKE_SUITE_ID, EMPTY, "psk_id_hash", EMPTY)
    const infoHash = yield* labeledExtract(mac, HPKE_SUITE_ID, EMPTY, "info_hash", input.info ?? EMPTY)
    const keyScheduleContext = concat(Uint8Array.of(MODE_BASE), pskIdHash, infoHash)
    const secret = yield* labeledExtract(mac, HPKE_SUITE_ID, sharedSecret, "secret", EMPTY)
    const key = yield* labeledExpand(mac, HPKE_SUITE_ID, secret, "key", keyScheduleContext, KEY_BYTES)
    const nonce = yield* labeledExpand(mac, HPKE_SUITE_ID, secret, "base_nonce", keyScheduleContext, NONCE_BYTES)
    const aeadKey = yield* Aead.key(Aead.aes256Gcm, key)

    return yield* aead.decrypt(aeadKey, input.ciphertext, { nonce, aad: input.aad ?? EMPTY })
  }).pipe(Effect.provide(cryptoLayer))

const decodeBase64 = (text: string, expectedBytes: number, what: string): Effect.Effect<Uint8Array, PushSealFailed> => {
  const decoded = Base64.decode(text)

  if (Result.isFailure(decoded) || decoded.success.length !== expectedBytes)
    return Effect.fail(new PushSealFailed({ message: `invalid ${what}` }))

  return Effect.succeed(decoded.success)
}

export const openPushRaw = (sealed: string, privateKey: string): Effect.Effect<Uint8Array, PushSealFailed> =>
  Effect.gen(function* () {
    const recipientPrivateKey = yield* decodeBase64(privateKey, KEY_BYTES, "push private key")
    const combined = yield* decodeBase64(sealed, PUSH_SEALED_BYTES, "sealed push payload")

    const plaintext = yield* openHpkeBase({
      recipientPrivateKey,
      enc: combined.subarray(0, Hpke.ENC_BYTES),
      ciphertext: combined.subarray(Hpke.ENC_BYTES),
      info: INFO_BYTES,
    }).pipe(Effect.mapError((error) => new PushSealFailed({ message: error.message })))

    if (plaintext.length !== PUSH_PLAINTEXT_BYTES)
      return yield* new PushSealFailed({
        message: `expected ${PUSH_PLAINTEXT_BYTES} plaintext bytes, got ${plaintext.length}`,
      })

    return plaintext
  })

export const openPush = (sealed: string, privateKey: string): Effect.Effect<PushPayload, PushSealFailed> =>
  openPushRaw(sealed, privateKey).pipe(
    Effect.flatMap((plaintext) =>
      decodePayloadJson(decoder.decode(plaintext)).pipe(
        Effect.mapError((error) => new PushSealFailed({ message: `invalid push payload: ${error.message}` })),
      ),
    ),
  )
