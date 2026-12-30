import fs from "node:fs"
import path from "node:path"

import { assert, describe, it } from "@effect/vitest"
import { Hpke } from "@vibest/core/push/hpke"
import {
  PUSH_INFO,
  PUSH_PLAINTEXT_BYTES,
  PUSH_SEALED_BYTES,
  PUSH_SEALED_LENGTH,
  PushSeal,
  padPush,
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

const pushLayer = PushSeal.layer.pipe(Layer.provideMerge(Hpke.layer), Layer.provide(SecureRandom.layerWebCrypto))

const RFC_9180_VECTOR = {
  info: "4f6465206f6e2061204772656369616e2055726e",
  ikmE: "2cd7c601cefb3d42a62b04b7a9041494c06c7843818e0ce28a8f704ae7ab20f9",
  ikmR: "dac33b0e9db1b59dbbea58d59a14e7b5896e9bdf98fad6891e99d1686492b9ee",
  skEm: "179d4b53b6365c45b600c4163b61d95cbc2f4d9e36f1695558dce265ab8bab11",
  skRm: "497b4502664cfea5d5af0b39934dac72242a74f8480451e1aee7d6a53320333d",
  pkEm: "6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256",
  pkRm: "430f4b9859665145a6b1ba274024487bd66f03a2dd577d7753c68d7d7d00c00c",
  enc: "6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256",
  shared_secret: "3101c54c3a4f87439eaac080699ed9bbcc726ffe44e860c0424ccb7e3e2ead7b",
  key_schedule_context:
    "004ce5472ecdd5093ba0aecb8f871ff13f1fbc90ee76f0e18ace1a1b7e565bafa306f6ef962c9ee7cea40407b5d60f0f26990472faae3ac44c78366f1cac1ecde1",
  secret: "2058ac9b02c1f52c1aaf08bedbec9198219751a94ef67b7d5f0c8b6e2b54ebfb",
  key: "f50b0609186798729ed0564b36ef2ef8044f1f9d05636874d1f46c819c7a669f",
  base_nonce: "151d9929e2449747889bc923",
  exporter_secret: "86017151bbff6a1940e8abae2ac9e0e7032e33df1eaaecc02ca6259b130d62df",
  encryptions: [
    {
      aad: "436f756e742d30",
      ct: "e5d84cd531cfb583096e7cfa9641bd3079cf3a91cda813c52deb5f512be9931980a41de125a925cdad859d5b7a",
      pt: "4265617574792069732074727574682c20747275746820626561757479",
    },
    {
      aad: "436f756e742d31",
      ct: "2c43aff25343fdbff864506f0818b9d87df84ea01b1a2144d23b4d40c26bf655fdf197fe40297a8aebeed5cc2d",
      pt: "4265617574792069732074727574682c20747275746820626561757479",
    },
    {
      aad: "436f756e742d32",
      ct: "e0a8f2cf92ff61215edbb8c55dc31fe9e2eb42a5685867bb6854211542099f9e940c4b41c192bc390835b1a5f7",
      pt: "4265617574792069732074727574682c20747275746820626561757479",
    },
  ],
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
      const ephemeral = yield* hpke.deriveKeyPair(fromHex(RFC_9180_VECTOR.ikmE))
      const recipientKeys = yield* hpke.deriveKeyPair(fromHex(RFC_9180_VECTOR.ikmR))

      assert.strictEqual(Hex.encode(ephemeral.privateKey), RFC_9180_VECTOR.skEm)
      assert.strictEqual(Hex.encode(ephemeral.publicKey), RFC_9180_VECTOR.pkEm)
      assert.strictEqual(Hex.encode(recipientKeys.privateKey), RFC_9180_VECTOR.skRm)
      assert.strictEqual(Hex.encode(recipientKeys.publicKey), RFC_9180_VECTOR.pkRm)

      const info = fromHex(RFC_9180_VECTOR.info)
      const sender = yield* hpke.setupSender(recipientKeys.publicKey, info, fromHex(RFC_9180_VECTOR.ikmE))

      assert.strictEqual(Hex.encode(sender.enc), RFC_9180_VECTOR.enc)
      assert.strictEqual(Hex.encode(sender.sharedSecret), RFC_9180_VECTOR.shared_secret)
      assert.strictEqual(Hex.encode(sender.keyScheduleContext), RFC_9180_VECTOR.key_schedule_context)
      assert.strictEqual(Hex.encode(sender.secret), RFC_9180_VECTOR.secret)
      assert.strictEqual(Hex.encode(sender.key), RFC_9180_VECTOR.key)
      assert.strictEqual(Hex.encode(sender.baseNonce), RFC_9180_VECTOR.base_nonce)
      assert.strictEqual(Hex.encode(sender.exporterSecret), RFC_9180_VECTOR.exporter_secret)

      const recipient = yield* hpke.setupRecipient(sender.enc, recipientKeys.privateKey, info)

      assert.strictEqual(Hex.encode(recipient.sharedSecret), RFC_9180_VECTOR.shared_secret)
      assert.strictEqual(Hex.encode(recipient.key), RFC_9180_VECTOR.key)
      assert.strictEqual(Hex.encode(recipient.baseNonce), RFC_9180_VECTOR.base_nonce)

      for (const [seq, encryption] of RFC_9180_VECTOR.encryptions.entries()) {
        const pt = fromHex(encryption.pt)
        const aad = fromHex(encryption.aad)
        const ct = yield* sender.seal(pt, aad, seq)
        assert.strictEqual(Hex.encode(ct), encryption.ct)

        const opened = yield* recipient.open(ct, aad, seq)
        assert.strictEqual(Hex.encode(opened), encryption.pt)
      }
    }).pipe(Effect.provide(pushLayer)),
  )
})

describe("PushSeal", () => {
  it.effect("pads every payload to 2,048 bytes and cuts a long body without splitting graphemes", () =>
    Effect.gen(function* () {
      const paddedShort = yield* padPush(SAMPLE)
      assert.strictEqual(paddedShort.byteLength, PUSH_PLAINTEXT_BYTES)
      assert.deepStrictEqual(JSON.parse(new TextDecoder().decode(paddedShort)), SAMPLE)

      const longBody = `${'café 🚀 "quoted"\n'.repeat(250)}`
      const paddedLong = yield* padPush({ ...SAMPLE, body: longBody })
      assert.strictEqual(paddedLong.byteLength, PUSH_PLAINTEXT_BYTES)

      const decoded = JSON.parse(new TextDecoder().decode(paddedLong)) as PushPayload
      assert.strictEqual(decoded.title, SAMPLE.title)
      assert.strictEqual(decoded.subtitle, SAMPLE.subtitle)
      assert.isTrue(decoded.body.endsWith("…"))
      assert.isBelow(decoded.body.length, longBody.length)
      assert.isFalse(decoded.body.includes("\ufffd"))
    }),
  )

  it.effect("seals to a fixed 2,796-character base64 string and opens with the matching private key", () =>
    Effect.gen(function* () {
      const hpke = yield* Hpke.Service
      const seal = yield* PushSeal.Service
      const recipient = yield* hpke.deriveKeyPair(fromHex(RFC_9180_VECTOR.ikmR))
      const wrong = yield* hpke.deriveKeyPair(fromHex(RFC_9180_VECTOR.ikmE))
      const publicKey = Base64.encode(recipient.publicKey)
      const privateKey = Base64.encode(recipient.privateKey)

      const sealed = yield* seal.sealPush(SAMPLE, publicKey)
      assert.strictEqual(sealed.length, PUSH_SEALED_LENGTH)
      assert.strictEqual(fromBase64(sealed).byteLength, PUSH_SEALED_BYTES)
      assert.deepStrictEqual(yield* seal.openPush(sealed, privateKey), SAMPLE)

      const sealedLong = yield* seal.sealPush({ ...SAMPLE, body: "x".repeat(5000) }, publicKey)
      assert.strictEqual(sealedLong.length, PUSH_SEALED_LENGTH)

      assert.isTrue(Exit.isFailure(yield* Effect.exit(seal.openPush(sealed, Base64.encode(wrong.privateKey)))))

      const tampered = fromBase64(sealed)
      tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff
      assert.isTrue(Exit.isFailure(yield* Effect.exit(seal.openPush(Base64.encode(tampered), privateKey))))

      assert.isTrue(Exit.isFailure(yield* Effect.exit(seal.sealPush(SAMPLE, Base64.encode(new Uint8Array(16))))))
      assert.isTrue(Exit.isFailure(yield* Effect.exit(seal.sealPush(SAMPLE, Base64.encode(new Uint8Array(32))))))
    }).pipe(Effect.provide(pushLayer)),
  )

  it.effect("matches the committed push-sealed.json fixture for the phone extension and relay", () =>
    Effect.gen(function* () {
      const hpke = yield* Hpke.Service
      const seal = yield* PushSeal.Service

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

      assert.strictEqual(fixture.info, PUSH_INFO)
      assert.strictEqual(fixture.plaintextBytes, PUSH_PLAINTEXT_BYTES)
      assert.strictEqual(fixture.sealedLength, PUSH_SEALED_LENGTH)

      const recipient = yield* hpke.deriveKeyPair(fromHex(fixture.recipient.ikm))
      assert.strictEqual(Base64.encode(recipient.privateKey), fixture.recipient.privateKey)
      assert.strictEqual(Base64.encode(recipient.publicKey), fixture.recipient.publicKey)

      const ephemeral = yield* hpke.deriveKeyPair(fromHex(fixture.ephemeral.ikm))
      assert.strictEqual(Base64.encode(ephemeral.publicKey), fixture.ephemeral.enc)

      const sealed = yield* seal.sealPush(fixture.payload, fixture.recipient.publicKey, fromHex(fixture.ephemeral.ikm))
      assert.strictEqual(sealed.length, PUSH_SEALED_LENGTH)
      assert.strictEqual(sealed, fixture.sealed)
      assert.strictEqual(fixture.relayRequest.sealed, fixture.sealed)
      assert.strictEqual(Base64.encode(fromBase64(sealed).subarray(0, Hpke.ENC_BYTES)), fixture.ephemeral.enc)

      assert.deepStrictEqual(yield* seal.openPush(fixture.sealed, fixture.recipient.privateKey), fixture.payload)
    }).pipe(Effect.provide(pushLayer)),
  )
})
