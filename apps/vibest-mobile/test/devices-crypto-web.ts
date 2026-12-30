import type { AppleSignInResult, DeviceIdentity, OpenedAuthLetter } from "../modules/vibest-push/index.ts"
import type { DevicesDriver } from "../src/devices/driver.ts"
import { LETTER_MODE_AUTH, LETTER_MODE_BASE, LETTER_PLAINTEXT_BYTES } from "../src/devices/protocol.ts"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const PKCS8_ED25519_PREFIX = Uint8Array.of(
  0x30,
  0x2e,
  0x02,
  0x01,
  0x00,
  0x30,
  0x05,
  0x06,
  0x03,
  0x2b,
  0x65,
  0x70,
  0x04,
  0x22,
  0x04,
  0x20,
)

const PKCS8_X25519_PREFIX = Uint8Array.of(
  0x30,
  0x2e,
  0x02,
  0x01,
  0x00,
  0x30,
  0x05,
  0x06,
  0x03,
  0x2b,
  0x65,
  0x6e,
  0x04,
  0x22,
  0x04,
  0x20,
)

const HPKE_V1 = encoder.encode("HPKE-v1")
const KEM_SUITE_ID = Uint8Array.of(0x4b, 0x45, 0x4d, 0x00, 0x20)
const HPKE_SUITE_ID = Uint8Array.of(0x48, 0x50, 0x4b, 0x45, 0x00, 0x20, 0x00, 0x01, 0x00, 0x02)
const LETTER_INFO = encoder.encode("vibest.letter.v1")
const RING_INFO = encoder.encode("vibest.push.v1")
const RING_PLAINTEXT_BYTES = 2048
const EMPTY = new Uint8Array(0)
const ZERO_SALT = new Uint8Array(32)

const u16be = (value: number): Uint8Array<ArrayBuffer> => Uint8Array.of((value >> 8) & 0xff, value & 0xff)

export const concatBytes = (...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let offset = 0

  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }

  return out
}

export const encodeHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

export const decodeHex = (hex: string): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(hex.length / 2)

  for (let i = 0; i < out.byteLength; i += 1) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)

  return out
}

export const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = ""

  for (let i = 0; i < bytes.byteLength; i += 1) binary += String.fromCharCode(bytes[i] ?? 0)

  return btoa(binary)
}

export const encodeBase64Url = (bytes: Uint8Array): string =>
  encodeBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")

export const decodeBase64 = (encoded: string): Uint8Array<ArrayBuffer> => {
  const normalized = encoded.replaceAll("-", "+").replaceAll("_", "/")
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="))
  const out = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)

  return out
}

export const sha256 = async (bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))

export const sha256Hex = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> => encodeHex(await sha256(bytes))

const hmacSha256 = async (
  keyBytes: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])

  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data))
}

const labeledExtract = (
  suiteId: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  label: string,
  ikm: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> =>
  hmacSha256(salt.byteLength === 0 ? ZERO_SALT : salt, concatBytes(HPKE_V1, suiteId, encoder.encode(label), ikm))

const labeledExpand = async (
  suiteId: Uint8Array<ArrayBuffer>,
  prk: Uint8Array<ArrayBuffer>,
  label: string,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> => {
  const block = await hmacSha256(
    prk,
    concatBytes(u16be(length), HPKE_V1, suiteId, encoder.encode(label), info, Uint8Array.of(1)),
  )

  return new Uint8Array(block.slice(0, length))
}

const importX25519Private = (raw: Uint8Array<ArrayBuffer>) =>
  crypto.subtle.importKey("pkcs8", concatBytes(PKCS8_X25519_PREFIX, raw), { name: "X25519" }, true, ["deriveBits"])

const importX25519Public = (raw: Uint8Array<ArrayBuffer>) =>
  crypto.subtle.importKey("raw", raw, { name: "X25519" }, true, [])

const importEd25519Private = (raw: Uint8Array<ArrayBuffer>) =>
  crypto.subtle.importKey("pkcs8", concatBytes(PKCS8_ED25519_PREFIX, raw), { name: "Ed25519" }, true, ["sign"])

const publicRawFromPrivate = async (privateKey: CryptoKey): Promise<Uint8Array<ArrayBuffer>> => {
  const jwk = await crypto.subtle.exportKey("jwk", privateKey)

  if (jwk.x === undefined) throw new Error("Expected JWK x coordinate")

  return decodeBase64(jwk.x)
}

const x25519Dh = async (
  privateKey: CryptoKey,
  publicKeyRaw: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const publicKey = await importX25519Public(publicKeyRaw)

  return new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: publicKey }, privateKey, 256))
}

const hpkeKeySchedule = async (
  hpkeMode: number,
  sharedSecret: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
) => {
  const pskIdHash = await labeledExtract(HPKE_SUITE_ID, EMPTY, "psk_id_hash", EMPTY)
  const infoHash = await labeledExtract(HPKE_SUITE_ID, EMPTY, "info_hash", info)
  const context = concatBytes(Uint8Array.of(hpkeMode), pskIdHash, infoHash)
  const secret = await labeledExtract(HPKE_SUITE_ID, sharedSecret, "secret", EMPTY)
  const key = await labeledExpand(HPKE_SUITE_ID, secret, "key", context, 32)
  const nonce = await labeledExpand(HPKE_SUITE_ID, secret, "base_nonce", context, 12)
  const aesKey = await crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["encrypt", "decrypt"])

  return { aesKey, nonce }
}

const padPlaintext = (json: string, length: number): Uint8Array<ArrayBuffer> => {
  const raw = encoder.encode(json)

  if (raw.byteLength > length) throw new Error(`Plaintext exceeds ${length} bytes`)
  const out = new Uint8Array(length)

  out.fill(0x20)
  out.set(raw, 0)

  return out
}

const trimTrailingSpaces = (bytes: Uint8Array): string => {
  let end = bytes.byteLength

  while (end > 0 && bytes[end - 1] === 0x20) end -= 1

  return decoder.decode(bytes.subarray(0, end))
}

export const hpkeSealBase = async (
  recipientPublicKeyRaw: Uint8Array<ArrayBuffer>,
  plaintext: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  aad: Uint8Array<ArrayBuffer>,
) => {
  const ephRaw = crypto.getRandomValues(new Uint8Array(32))
  const ephPriv = await importX25519Private(ephRaw)
  const enc = await publicRawFromPrivate(ephPriv)
  const dh = await x25519Dh(ephPriv, recipientPublicKeyRaw)
  const eaePrk = await labeledExtract(KEM_SUITE_ID, EMPTY, "eae_prk", dh)

  const sharedSecret = await labeledExpand(
    KEM_SUITE_ID,
    eaePrk,
    "shared_secret",
    concatBytes(enc, recipientPublicKeyRaw),
    32,
  )

  const { aesKey, nonce } = await hpkeKeySchedule(0x00, sharedSecret, info)

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad }, aesKey, plaintext),
  )

  return { enc, ciphertext }
}

export const hpkeOpenBase = async (
  recipientPrivateKey: CryptoKey,
  recipientPublicKeyRaw: Uint8Array<ArrayBuffer>,
  enc: Uint8Array<ArrayBuffer>,
  ciphertext: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  aad: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const dh = await x25519Dh(recipientPrivateKey, enc)
  const eaePrk = await labeledExtract(KEM_SUITE_ID, EMPTY, "eae_prk", dh)

  const sharedSecret = await labeledExpand(
    KEM_SUITE_ID,
    eaePrk,
    "shared_secret",
    concatBytes(enc, recipientPublicKeyRaw),
    32,
  )

  const { aesKey, nonce } = await hpkeKeySchedule(0x00, sharedSecret, info)

  return new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, additionalData: aad }, aesKey, ciphertext),
  )
}

export const hpkeSealAuth = async (
  recipientPublicKeyRaw: Uint8Array<ArrayBuffer>,
  senderPrivateKey: CryptoKey,
  senderPublicKeyRaw: Uint8Array<ArrayBuffer>,
  plaintext: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  aad: Uint8Array<ArrayBuffer>,
) => {
  const ephRaw = crypto.getRandomValues(new Uint8Array(32))
  const ephPriv = await importX25519Private(ephRaw)
  const enc = await publicRawFromPrivate(ephPriv)

  const dh = concatBytes(
    await x25519Dh(ephPriv, recipientPublicKeyRaw),
    await x25519Dh(senderPrivateKey, recipientPublicKeyRaw),
  )

  const eaePrk = await labeledExtract(KEM_SUITE_ID, EMPTY, "eae_prk", dh)

  const sharedSecret = await labeledExpand(
    KEM_SUITE_ID,
    eaePrk,
    "shared_secret",
    concatBytes(enc, recipientPublicKeyRaw, senderPublicKeyRaw),
    32,
  )

  const { aesKey, nonce } = await hpkeKeySchedule(0x02, sharedSecret, info)

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad }, aesKey, plaintext),
  )

  return { enc, ciphertext }
}

export const hpkeOpenAuth = async (
  recipientPrivateKey: CryptoKey,
  recipientPublicKeyRaw: Uint8Array<ArrayBuffer>,
  senderPublicKeyRaw: Uint8Array<ArrayBuffer>,
  enc: Uint8Array<ArrayBuffer>,
  ciphertext: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  aad: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const dh = concatBytes(
    await x25519Dh(recipientPrivateKey, enc),
    await x25519Dh(recipientPrivateKey, senderPublicKeyRaw),
  )

  const eaePrk = await labeledExtract(KEM_SUITE_ID, EMPTY, "eae_prk", dh)

  const sharedSecret = await labeledExpand(
    KEM_SUITE_ID,
    eaePrk,
    "shared_secret",
    concatBytes(enc, recipientPublicKeyRaw, senderPublicKeyRaw),
    32,
  )

  const { aesKey, nonce } = await hpkeKeySchedule(0x02, sharedSecret, info)

  return new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, additionalData: aad }, aesKey, ciphertext),
  )
}

export interface TestWebCryptoDriverOptions {
  readonly serviceUrl: string
  readonly deviceName: string
  readonly linkPrivateKeyHex?: string
  readonly sealPrivateKeyBase64?: string
  readonly now?: () => number
  readonly fetch?: typeof globalThis.fetch
  readonly signInWithApple?: (nonce: string | null, requestEmail: boolean) => Promise<AppleSignInResult | null>
}

export const createWebCryptoDevicesDriver = async (options: TestWebCryptoDriverOptions) => {
  const linkPrivRaw =
    options.linkPrivateKeyHex === undefined
      ? crypto.getRandomValues(new Uint8Array(32))
      : decodeHex(options.linkPrivateKeyHex)

  const sealPrivRaw =
    options.sealPrivateKeyBase64 === undefined
      ? crypto.getRandomValues(new Uint8Array(32))
      : decodeBase64(options.sealPrivateKeyBase64)

  const linkPriv = await importEd25519Private(linkPrivRaw)
  const linkPubRaw = await publicRawFromPrivate(linkPriv)
  const linkKey = encodeHex(linkPubRaw)
  const phoneId = await sha256Hex(linkPubRaw)

  const sealPriv = await importX25519Private(sealPrivRaw)
  const sealPubRaw = await publicRawFromPrivate(sealPriv)
  const sealKey = encodeBase64(sealPubRaw)

  const identity: DeviceIdentity = { linkKey, phoneId, sealKey }

  const appleCalls: { readonly nonce: string | null; readonly requestEmail: boolean }[] = []

  const openRing = async (sealed: string): Promise<string> => {
    const combined = decodeBase64(sealed)

    if (combined.byteLength !== 2096) throw new Error(`Invalid ring size ${combined.byteLength}`)
    const enc = new Uint8Array(combined.slice(0, 32))
    const ciphertext = new Uint8Array(combined.slice(32))
    const plaintext = await hpkeOpenBase(sealPriv, sealPubRaw, enc, ciphertext, RING_INFO, EMPTY)

    return trimTrailingSpaces(plaintext)
  }

  const driver: DevicesDriver = {
    serviceUrl: options.serviceUrl,
    deviceName: () => options.deviceName,
    now: options.now ?? (() => Date.now()),
    fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    readIdentity: async () => identity,
    phoneId: async (linkKeyHex) => sha256Hex(decodeHex(linkKeyHex)),
    signRequest: async (method, path, timestamp, body) => {
      const bodyHash = await sha256Hex(encoder.encode(body))
      const text = `vibest-account-v1\n${method.toUpperCase()}\n${path}\n${timestamp}\n${bodyHash}`
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, linkPriv, encoder.encode(text)))

      return `Ed25519 ${phoneId}.${timestamp}.${encodeBase64Url(sig)}`
    },
    randomHex: async (byteCount) => encodeHex(crypto.getRandomValues(new Uint8Array(byteCount))),
    pairCommit: async (linkKeyHex, sealKeyBase64, nonceHex) =>
      sha256Hex(
        concatBytes(
          encoder.encode("vibest.pair.commit.v1"),
          Uint8Array.of(0x00),
          decodeHex(linkKeyHex),
          decodeBase64(sealKeyBase64),
          decodeHex(nonceHex),
        ),
      ),
    pairCode: async (
      newLinkKeyHex,
      newSealKeyBase64,
      newNonceHex,
      existingLinkKeyHex,
      existingSealKeyBase64,
      existingNonceHex,
    ) => {
      const digest = await sha256(
        concatBytes(
          encoder.encode("vibest.pair.code.v1"),
          Uint8Array.of(0x00),
          decodeHex(newLinkKeyHex),
          decodeBase64(newSealKeyBase64),
          decodeHex(newNonceHex),
          decodeHex(existingLinkKeyHex),
          decodeBase64(existingSealKeyBase64),
          decodeHex(existingNonceHex),
        ),
      )

      const num = new DataView(digest.buffer).getUint32(0, false) % 1_000_000
      const digits = String(num).padStart(6, "0")

      return `${digits.slice(0, 3)} ${digits.slice(3)}`
    },
    sealBaseLetter: async (json, recipientSealKey) => {
      const padded = padPlaintext(json, LETTER_PLAINTEXT_BYTES)

      const { enc, ciphertext } = await hpkeSealBase(
        decodeBase64(recipientSealKey),
        padded,
        LETTER_INFO,
        Uint8Array.of(LETTER_MODE_BASE),
      )

      return encodeBase64(concatBytes(Uint8Array.of(LETTER_MODE_BASE), enc, ciphertext))
    },
    sealAuthLetter: async (json, recipientSealKey) => {
      const padded = padPlaintext(json, LETTER_PLAINTEXT_BYTES)

      const { enc, ciphertext } = await hpkeSealAuth(
        decodeBase64(recipientSealKey),
        sealPriv,
        sealPubRaw,
        padded,
        LETTER_INFO,
        Uint8Array.of(LETTER_MODE_AUTH),
      )

      return encodeBase64(concatBytes(Uint8Array.of(LETTER_MODE_AUTH), enc, ciphertext))
    },
    letterMode: async (sealed) => {
      const bytes = decodeBase64(sealed)

      if (bytes.byteLength !== 4096) throw new Error(`Invalid letter length ${bytes.byteLength}`)
      const mode = bytes[0]

      if (mode !== LETTER_MODE_BASE && mode !== LETTER_MODE_AUTH) throw new Error(`Invalid mode ${String(mode)}`)

      return mode
    },
    openBaseLetter: async (sealed) => {
      const bytes = decodeBase64(sealed)

      if (bytes.byteLength !== 4096 || bytes[0] !== LETTER_MODE_BASE) throw new Error("Invalid base letter")
      const enc = new Uint8Array(bytes.slice(1, 33))
      const ciphertext = new Uint8Array(bytes.slice(33))

      const plaintext = await hpkeOpenBase(
        sealPriv,
        sealPubRaw,
        enc,
        ciphertext,
        LETTER_INFO,
        Uint8Array.of(LETTER_MODE_BASE),
      )

      return trimTrailingSpaces(plaintext)
    },
    openAuthLetter: async (sealed, trustedSealKeys) => {
      const bytes = decodeBase64(sealed)

      if (bytes.byteLength !== 4096 || bytes[0] !== LETTER_MODE_AUTH) throw new Error("Invalid auth letter")
      const enc = new Uint8Array(bytes.slice(1, 33))
      const ciphertext = new Uint8Array(bytes.slice(33))

      for (const senderSealKey of trustedSealKeys) {
        try {
          const plaintext = await hpkeOpenAuth(
            sealPriv,
            sealPubRaw,
            decodeBase64(senderSealKey),
            enc,
            ciphertext,
            LETTER_INFO,
            Uint8Array.of(LETTER_MODE_AUTH),
          )

          return { senderSealKey, json: trimTrailingSpaces(plaintext) } satisfies OpenedAuthLetter
        } catch {
          continue
        }
      }

      return null
    },
    sealRing: async (json, recipientSealKey) => {
      const padded = padPlaintext(json, RING_PLAINTEXT_BYTES)
      const { enc, ciphertext } = await hpkeSealBase(decodeBase64(recipientSealKey), padded, RING_INFO, EMPTY)

      return encodeBase64(concatBytes(enc, ciphertext))
    },
    signInWithApple: async (nonce, requestEmail) => {
      appleCalls.push({ nonce, requestEmail })

      if (options.signInWithApple !== undefined) return options.signInWithApple(nonce, requestEmail)

      return {
        identityToken: JSON.stringify({
          sub: "apple-user-1",
          nonce,
          ...(requestEmail && { email: "user@privaterelay.appleid.com" }),
        }),
        authorizationCode: `code-${appleCalls.length}`,
      }
    },
  }

  return { driver, identity, appleCalls, openRing }
}
