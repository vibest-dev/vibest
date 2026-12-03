import { Config, Data, Effect, FileSystem, Layer, Option, Path, Result, Schema } from "effect"
import { Aead, SecureRandom } from "effect/crypto"
import { Base64 } from "effect/encoding"

import { PrivateFile } from "./private-file.ts"

export * as SealedFile from "./sealed-file.ts"

const KEY_BYTES = 32
const NONCE_BYTES = 12
const TAG_BYTES = 16

export const Envelope = Schema.Struct({
  version: Schema.Literal(1),
  algorithm: Schema.Literal("aes-256-gcm"),
  iv: Schema.String,
  ciphertext: Schema.String,
  tag: Schema.String,
})

export type Envelope = typeof Envelope.Type

export class SealedFileError extends Data.TaggedError("SealedFileError")<{ readonly message: string }> {}

export interface Options {
  readonly dataFile: string
  readonly keyFile: string
  readonly keyEnv: string
}

export interface Interface {
  readonly readPrivate: (target: string) => Effect.Effect<Option.Option<string>, SealedFileError>
  readonly seal: (plaintext: string, aad: string) => Effect.Effect<Envelope, SealedFileError>
  readonly open: (envelope: Envelope, aad: string) => Effect.Effect<string, SealedFileError>
}

const failure = (message: string) => new SealedFileError({ message })

const fromMessage = (error: { readonly message: string }) => failure(error.message)

const decodeBase64 = (text: string, message: string): Effect.Effect<Uint8Array, SealedFileError> => {
  const decoded = Base64.decode(text)

  return Result.isSuccess(decoded) ? Effect.succeed(decoded.success) : Effect.fail(failure(message))
}

const standardBase64 = (text: string) => {
  const bare = text.replaceAll(/\s/g, "").replaceAll("-", "+").replaceAll("_", "/").replace(/=+$/, "")

  return bare.padEnd(Math.ceil(bare.length / 4) * 4, "=")
}

export const decodeKey = (text: string, message: string) =>
  decodeBase64(standardBase64(text), message).pipe(
    Effect.flatMap((bytes) => (bytes.length === KEY_BYTES ? Effect.succeed(bytes) : Effect.fail(failure(message)))),
  )

const crypto = Aead.layerWebCrypto.pipe(Layer.provideMerge(SecureRandom.layerWebCrypto))

export const make = (options: Options) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const aead = yield* Aead.Aead
    const random = yield* SecureRandom.SecureRandom
    const envKey = (yield* Config.String(options.keyEnv).pipe(Config.withDefault(""), Effect.orDie)).trim()
    const encoder = new TextEncoder()
    const unreadable = failure(`${options.dataFile} could not be decrypted with its key`)

    const requirePrivate = (target: string) =>
      fs.lstat(target).pipe(
        Effect.map((info) => info.type === "File" && (info.mode & 0o077) === 0),
        Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(true)),
        Effect.orElseSucceed(() => false),
        Effect.flatMap((ok) =>
          ok ? Effect.void : Effect.fail(failure(`${target} is not a private regular file (0o600 required)`)),
        ),
      )

    const readPrivate = (target: string) =>
      requirePrivate(target).pipe(
        Effect.andThen(
          fs.readFileString(target).pipe(
            Effect.map(Option.some),
            Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(Option.none<string>())),
            Effect.mapError(fromMessage),
          ),
        ),
      )

    const generate = Effect.gen(function* () {
      if (yield* fs.exists(options.dataFile).pipe(Effect.mapError(fromMessage)))
        return yield* failure(
          `${options.dataFile} exists but its key ${options.keyFile} is missing: restore the key, or remove ${options.dataFile} to start over`,
        )
      const generated = yield* random.randomBytes(KEY_BYTES)
      yield* PrivateFile.writePrivateAtomic(fs, path, options.keyFile, Base64.encode(generated)).pipe(
        Effect.mapError(fromMessage),
      )

      return generated
    })

    const key = Effect.gen(function* () {
      if (envKey !== "") return yield* decodeKey(envKey, `${options.keyEnv} must be a base64-encoded 32-byte key`)
      const stored = yield* readPrivate(options.keyFile)

      return Option.isSome(stored)
        ? yield* decodeKey(stored.value.trim(), `${options.keyFile} is corrupted`)
        : yield* generate
    }).pipe(Effect.flatMap((bytes) => Aead.key(Aead.aes256Gcm, bytes).pipe(Effect.mapError(fromMessage))))

    const seal = (plaintext: string, aad: string) =>
      Effect.gen(function* () {
        const nonce = yield* random.randomBytes(NONCE_BYTES)

        const sealed = yield* aead
          .encrypt(yield* key, encoder.encode(plaintext), { nonce, aad: encoder.encode(aad) })
          .pipe(Effect.mapError(fromMessage))

        return {
          version: 1,
          algorithm: "aes-256-gcm",
          iv: Base64.encode(nonce),
          ciphertext: Base64.encode(sealed.subarray(0, sealed.length - TAG_BYTES)),
          tag: Base64.encode(sealed.subarray(sealed.length - TAG_BYTES)),
        } satisfies Envelope
      })

    const open = (envelope: Envelope, aad: string) =>
      Effect.gen(function* () {
        const nonce = yield* decodeBase64(envelope.iv, unreadable.message)
        const ciphertext = yield* decodeBase64(envelope.ciphertext, unreadable.message)
        const tag = yield* decodeBase64(envelope.tag, unreadable.message)

        const plaintext = yield* aead
          .decrypt(yield* key, new Uint8Array([...ciphertext, ...tag]), { nonce, aad: encoder.encode(aad) })
          .pipe(Effect.mapError(() => unreadable))

        return new TextDecoder().decode(plaintext)
      })

    return { readPrivate, seal, open } satisfies Interface
  }).pipe(Effect.provide(crypto))
