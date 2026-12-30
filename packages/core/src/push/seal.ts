import { Attention } from "@vibest/schema/attention"
import { Environment } from "@vibest/schema/environment"
import { ProjectId } from "@vibest/schema/id"
import { Session } from "@vibest/schema/session"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Result, Schema } from "effect"
import { Base64 } from "effect/encoding"

import { Hpke } from "./hpke.ts"

export * as PushSeal from "./seal.ts"

export const PUSH_PLAINTEXT_BYTES = 2048
export const PUSH_SEALED_BYTES = Hpke.ENC_BYTES + PUSH_PLAINTEXT_BYTES + Hpke.TAG_BYTES
export const PUSH_SEALED_LENGTH = Math.ceil(PUSH_SEALED_BYTES / 3) * 4
export const PUSH_INFO = "vibest.push.v1"

const SPACE = 0x20
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const INFO_BYTES = encoder.encode(PUSH_INFO)

export const PushPayload = Schema.Struct({
  title: Schema.String,
  subtitle: Schema.optionalKey(Schema.String),
  body: Schema.String,
  environmentId: Environment.Id,
  projectId: Schema.optionalKey(ProjectId),
  attentionId: Schema.optionalKey(Attention.ID),
  sessionId: Schema.optionalKey(Session.Id),
})

export type PushPayload = typeof PushPayload.Type

const decodePayloadJson = Schema.decodeUnknownEffect(Schema.fromJsonString(PushPayload))

export class PushSealFailed extends Schema.TaggedError<PushSealFailed>()("PushSealFailed", {
  message: Schema.String,
}) {}

const failure = (message: string) => new PushSealFailed({ message })

const encodedBytes = (payload: PushPayload) => encoder.encode(JSON.stringify(payload))

const padToBlock = (bytes: Uint8Array) => {
  const padded = new Uint8Array(PUSH_PLAINTEXT_BYTES)
  padded.fill(SPACE)
  padded.set(bytes)

  return padded
}

const fitString = (value: string, build: (candidate: string) => PushPayload): string => {
  let low = 0
  let high = value.length
  let best = ""

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const candidate = mid === 0 ? "" : Text.cut(value, mid)

    if (encodedBytes(build(candidate)).byteLength <= PUSH_PLAINTEXT_BYTES) {
      best = candidate
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return best
}

export const padPush = (payload: PushPayload): Effect.Effect<Uint8Array, PushSealFailed> =>
  Effect.suspend(() => {
    const direct = encodedBytes(payload)

    if (direct.byteLength <= PUSH_PLAINTEXT_BYTES) return Effect.succeed(padToBlock(direct))

    let fitted: PushPayload = { ...payload, body: "" }

    if (encodedBytes(fitted).byteLength > PUSH_PLAINTEXT_BYTES && fitted.subtitle !== undefined) {
      const subtitle = fitString(fitted.subtitle, (candidate) => ({ ...fitted, subtitle: candidate }))
      fitted = { ...fitted, subtitle }
    }

    if (encodedBytes(fitted).byteLength > PUSH_PLAINTEXT_BYTES) {
      const title = fitString(fitted.title, (candidate) => ({ ...fitted, title: candidate }))
      fitted = { ...fitted, title }
    }

    if (encodedBytes(fitted).byteLength > PUSH_PLAINTEXT_BYTES)
      return Effect.fail(failure("push payload exceeds the 2048-byte block even with empty text"))

    const body = fitString(payload.body, (candidate) => ({ ...fitted, body: candidate }))

    return Effect.succeed(padToBlock(encodedBytes({ ...fitted, body })))
  })

const decodeBase64 = (text: string, expectedBytes: number, what: string): Effect.Effect<Uint8Array, PushSealFailed> => {
  const decoded = Base64.decode(text)

  if (Result.isFailure(decoded) || decoded.success.length !== expectedBytes)
    return Effect.fail(failure(`invalid ${what}`))

  return Effect.succeed(decoded.success)
}

export interface Interface {
  readonly sealPush: (
    payload: PushPayload,
    publicKey: string,
    ephemeralIkm?: Uint8Array,
  ) => Effect.Effect<string, PushSealFailed>
  readonly openPush: (sealed: string, privateKey: string) => Effect.Effect<PushPayload, PushSealFailed>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/PushSeal") {}

export const make = Effect.gen(function* () {
  const hpke = yield* Hpke.Service

  const sealPush = Effect.fn("PushSeal.sealPush")(function* (
    payload: PushPayload,
    publicKey: string,
    ephemeralIkm?: Uint8Array,
  ) {
    const recipientPublicKey = yield* decodeBase64(publicKey, Hpke.ENC_BYTES, "push public key")
    const plaintext = yield* padPush(payload)

    const { enc, ciphertext } = yield* hpke
      .sealBase({ recipientPublicKey, plaintext, info: INFO_BYTES, ephemeralIkm })
      .pipe(Effect.mapError((error) => failure(error.message)))

    const combined = new Uint8Array(PUSH_SEALED_BYTES)
    combined.set(enc, 0)
    combined.set(ciphertext, Hpke.ENC_BYTES)

    return Base64.encode(combined)
  })

  const openPush = Effect.fn("PushSeal.openPush")(function* (sealed: string, privateKey: string) {
    const recipientPrivateKey = yield* decodeBase64(privateKey, Hpke.KEY_BYTES, "push private key")
    const combined = yield* decodeBase64(sealed, PUSH_SEALED_BYTES, "sealed push payload")

    const plaintext = yield* hpke
      .openBase({
        recipientPrivateKey,
        enc: combined.subarray(0, Hpke.ENC_BYTES),
        ciphertext: combined.subarray(Hpke.ENC_BYTES),
        info: INFO_BYTES,
      })
      .pipe(Effect.mapError((error) => failure(error.message)))

    if (plaintext.length !== PUSH_PLAINTEXT_BYTES)
      return yield* failure(`expected ${PUSH_PLAINTEXT_BYTES} plaintext bytes, got ${plaintext.length}`)

    return yield* decodePayloadJson(decoder.decode(plaintext)).pipe(
      Effect.mapError((error) => failure(`invalid push payload: ${error.message}`)),
    )
  })

  return Service.of({ sealPush, openPush })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Hpke.node],
})
