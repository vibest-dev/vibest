import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { derivePushKeyPair, openHpkeBase, openPush, openPushRaw } from "@vibest/core/fakes/push"
import { Hpke } from "@vibest/core/push/hpke"
import {
  PUSH_INFO,
  PUSH_PLAINTEXT_BYTES,
  PUSH_SEALED_BYTES,
  PUSH_SEALED_LENGTH,
  PushSeal,
  type PushPayload,
} from "@vibest/core/push/seal"
import { Attention } from "@vibest/schema/attention"
import { Environment } from "@vibest/schema/environment"
import { ProjectId } from "@vibest/schema/id"
import { Effect, Exit, Layer, Result } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64, Hex } from "effect/encoding"

const fromHex = (hex: string) => {
  const decoded = Hex.decode(hex)

  if (Result.isFailure(decoded)) throw new Error(`bad hex: ${hex}`)

  return decoded.success
}

const fromBase64 = (text: string) => {
  const decoded = Base64.decode(text)

  if (Result.isFailure(decoded)) throw new Error(`bad base64: ${text}`)

  return decoded.success
}

const fixedRandom = (hex: string) =>
  Layer.succeed(
    SecureRandom.SecureRandom,
    SecureRandom.make(() => fromHex(hex)),
  )

const pushLayer = PushSeal.layer.pipe(Layer.provideMerge(Hpke.layer), Layer.provide(SecureRandom.layerWebCrypto))

const RFC_9180_VECTOR = {
  info: "4f6465206f6e2061204772656369616e2055726e",
  ikmE: "2cd7c601cefb3d42a62b04b7a9041494c06c7843818e0ce28a8f704ae7ab20f9",
  ikmR: "dac33b0e9db1b59dbbea58d59a14e7b5896e9bdf98fad6891e99d1686492b9ee",
  skRm: "497b4502664cfea5d5af0b39934dac72242a74f8480451e1aee7d6a53320333d",
  pkRm: "430f4b9859665145a6b1ba274024487bd66f03a2dd577d7753c68d7d7d00c00c",
  enc: "6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256",
  aad: "436f756e742d30",
  pt: "4265617574792069732074727574682c20747275746820626561757479",
  ct: "e5d84cd531cfb583096e7cfa9641bd3079cf3a91cda813c52deb5f512be9931980a41de125a925cdad859d5b7a",
} as const

const SAMPLE: PushPayload = {
  title: "Login page",
  subtitle: "Shop",
  body: "Three places still use the old page. May I delete it?",
  environmentId: Environment.Id.make("11111111-1111-4111-8111-111111111111"),
  projectId: ProjectId.make("prj_1111111111110000000000000P"),
  attentionId: Attention.ID.make("att_1111111111110000000000000A"),
}

const FIXTURE_PATH = path.resolve(import.meta.dirname, "../fixtures/push-sealed.json")

describe("HPKE RFC 9180 (X25519, HKDF-SHA256, AES-256-GCM, base mode)", () => {
  it.effect("matches the published CFRG RFC 9180 test vector for mode 0, KEM 0x0020, KDF 0x0001, AEAD 0x0002", () =>
    Effect.gen(function* () {
      const hpke = yield* Hpke.Service
      const recipientKeys = yield* derivePushKeyPair(fromHex(RFC_9180_VECTOR.ikmR))

      assert.strictEqual(Hex.encode(recipientKeys.privateKey), RFC_9180_VECTOR.skRm)
      assert.strictEqual(Hex.encode(recipientKeys.publicKey), RFC_9180_VECTOR.pkRm)

      const info = fromHex(RFC_9180_VECTOR.info)
      const aad = fromHex(RFC_9180_VECTOR.aad)
      const pt = fromHex(RFC_9180_VECTOR.pt)
      const { enc, ciphertext } = yield* hpke.seal(recipientKeys.publicKey, pt, info, aad)

      assert.strictEqual(Hex.encode(enc), RFC_9180_VECTOR.enc)
      assert.strictEqual(Hex.encode(ciphertext), RFC_9180_VECTOR.ct)

      const opened = yield* openHpkeBase({
        recipientPrivateKey: recipientKeys.privateKey,
        enc,
        ciphertext,
        info,
        aad,
      })

      assert.strictEqual(Hex.encode(opened), RFC_9180_VECTOR.pt)
    }).pipe(Effect.provide(Hpke.layer.pipe(Layer.provide(fixedRandom(RFC_9180_VECTOR.ikmE))))),
  )
})

describe("PushSeal", () => {
  it.effect("pads every payload to 2,048 bytes and cuts a long body without splitting graphemes", () =>
    Effect.gen(function* () {
      const seal = yield* PushSeal.Service
      const recipient = yield* derivePushKeyPair(fromHex(RFC_9180_VECTOR.ikmR))
      const publicKey = Base64.encode(recipient.publicKey)
      const privateKey = Base64.encode(recipient.privateKey)

      const sealedShort = yield* seal.sealPush(SAMPLE, publicKey)
      const paddedShort = yield* openPushRaw(sealedShort, privateKey)
      assert.strictEqual(paddedShort.byteLength, PUSH_PLAINTEXT_BYTES)
      assert.deepStrictEqual(JSON.parse(new TextDecoder().decode(paddedShort)), SAMPLE)

      const longBody = `${'café 🚀 "quoted"\n'.repeat(250)}`
      const sealedLong = yield* seal.sealPush({ ...SAMPLE, body: longBody }, publicKey)
      const paddedLong = yield* openPushRaw(sealedLong, privateKey)
      assert.strictEqual(paddedLong.byteLength, PUSH_PLAINTEXT_BYTES)

      const decoded = JSON.parse(new TextDecoder().decode(paddedLong)) as PushPayload
      assert.strictEqual(decoded.title, SAMPLE.title)
      assert.strictEqual(decoded.subtitle, SAMPLE.subtitle)
      assert.isTrue(decoded.body.endsWith("…"))
      assert.isBelow(decoded.body.length, longBody.length)
      assert.isFalse(decoded.body.includes("\ufffd"))
    }).pipe(Effect.provide(pushLayer)),
  )

  it.effect("seals to a fixed 2,796-character base64 string with a fresh ephemeral key per seal", () =>
    Effect.gen(function* () {
      const seal = yield* PushSeal.Service
      const recipient = yield* derivePushKeyPair(fromHex(RFC_9180_VECTOR.ikmR))
      const wrong = yield* derivePushKeyPair(fromHex(RFC_9180_VECTOR.ikmE))
      const publicKey = Base64.encode(recipient.publicKey)
      const privateKey = Base64.encode(recipient.privateKey)

      const sealed = yield* seal.sealPush(SAMPLE, publicKey)
      const again = yield* seal.sealPush(SAMPLE, publicKey)
      const sealedBytes = fromBase64(sealed)
      const againBytes = fromBase64(again)

      assert.strictEqual(sealed.length, PUSH_SEALED_LENGTH)
      assert.strictEqual(again.length, PUSH_SEALED_LENGTH)
      assert.strictEqual(sealedBytes.byteLength, PUSH_SEALED_BYTES)
      assert.notStrictEqual(
        Hex.encode(sealedBytes.subarray(0, Hpke.ENC_BYTES)),
        Hex.encode(againBytes.subarray(0, Hpke.ENC_BYTES)),
      )
      assert.deepStrictEqual(yield* openPush(sealed, privateKey), SAMPLE)
      assert.deepStrictEqual(yield* openPush(again, privateKey), SAMPLE)

      const sealedLong = yield* seal.sealPush({ ...SAMPLE, body: "x".repeat(5000) }, publicKey)
      assert.strictEqual(sealedLong.length, PUSH_SEALED_LENGTH)

      assert.isTrue(Exit.isFailure(yield* Effect.exit(openPush(sealed, Base64.encode(wrong.privateKey)))))

      const tampered = fromBase64(sealed)
      tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff
      assert.isTrue(Exit.isFailure(yield* Effect.exit(openPush(Base64.encode(tampered), privateKey))))

      assert.isTrue(Exit.isFailure(yield* Effect.exit(seal.sealPush(SAMPLE, Base64.encode(new Uint8Array(16))))))
      assert.isTrue(Exit.isFailure(yield* Effect.exit(seal.sealPush(SAMPLE, Base64.encode(new Uint8Array(32))))))
    }).pipe(Effect.provide(pushLayer)),
  )

  it.effect("matches the committed push-sealed.json fixture for the phone extension and relay", () => {
    const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8")) as {
      readonly info: string
      readonly plaintextBytes: number
      readonly sealedLength: number
      readonly recipient: { readonly ikm: string; readonly privateKey: string; readonly publicKey: string }
      readonly ephemeral: { readonly ikm: string; readonly enc: string }
      readonly payload: PushPayload
      readonly sealed: string
      readonly relayRequest: { readonly token: string; readonly sealed: string }
    }

    const deterministicLayer = PushSeal.layer.pipe(
      Layer.provide(Hpke.layer),
      Layer.provide(fixedRandom(fixture.ephemeral.ikm)),
    )

    return Effect.gen(function* () {
      const seal = yield* PushSeal.Service

      assert.strictEqual(fixture.info, PUSH_INFO)
      assert.strictEqual(fixture.plaintextBytes, PUSH_PLAINTEXT_BYTES)
      assert.strictEqual(fixture.sealedLength, PUSH_SEALED_LENGTH)

      const recipient = yield* derivePushKeyPair(fromHex(fixture.recipient.ikm))
      assert.strictEqual(Base64.encode(recipient.privateKey), fixture.recipient.privateKey)
      assert.strictEqual(Base64.encode(recipient.publicKey), fixture.recipient.publicKey)

      const ephemeral = yield* derivePushKeyPair(fromHex(fixture.ephemeral.ikm))
      assert.strictEqual(Base64.encode(ephemeral.publicKey), fixture.ephemeral.enc)

      const sealed = yield* seal.sealPush(fixture.payload, fixture.recipient.publicKey)
      assert.strictEqual(sealed.length, PUSH_SEALED_LENGTH)
      assert.strictEqual(sealed, fixture.sealed)
      assert.strictEqual(fixture.relayRequest.sealed, fixture.sealed)
      assert.strictEqual(Base64.encode(fromBase64(sealed).subarray(0, Hpke.ENC_BYTES)), fixture.ephemeral.enc)

      assert.deepStrictEqual(yield* openPush(fixture.sealed, fixture.recipient.privateKey), fixture.payload)
    }).pipe(Effect.provide(deterministicLayer))
  })
})
