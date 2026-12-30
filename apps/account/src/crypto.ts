export const HEX_32_PATTERN = /^[0-9a-f]{64}$/
export const SEAL_KEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/
export const PUSH_TOKEN_PATTERN = /^(?:[0-9a-fA-F]{2}){32,128}$/
export const PUSH_PLAINTEXT_BYTES = 2048
export const PUSH_INFO = "vibest.push.v1"

const AUTH_PATTERN = /^Ed25519 ([0-9a-f]{64})\.(\d{1,12})\.([A-Za-z0-9_-]{86})$/
const PERSON_ID_PATTERN = /^p_[A-Za-z0-9_-]{16,64}$/
const MAC_PATTERN = /^[A-Za-z0-9_-]{43}$/
const MAX_SKEW_SECONDS = 300
const SPACE = 0x20
const KEY_BYTES = 32
const NONCE_BYTES = 12
const EMPTY = new Uint8Array(0)
const ZERO_SALT = new Uint8Array(32)
export const encoder = new TextEncoder()
export const decoder = new TextDecoder()

export interface ParsedAuth {
  readonly phoneId: string
  readonly timestamp: number
  readonly signature: Uint8Array<ArrayBuffer>
}

export interface VerifySignatureInput {
  readonly auth: ParsedAuth
  readonly linkKeyHex: string
  readonly method: string
  readonly path: string
  readonly body: Uint8Array<ArrayBuffer>
  readonly nowSeconds: number
}

export const isString = (value: unknown): value is string => Object.prototype.toString.call(value) === "[object String]"

export const isBoolean = (value: unknown): value is boolean =>
  Object.prototype.toString.call(value) === "[object Boolean]"

const u16be = (value: number): Uint8Array<ArrayBuffer> => Uint8Array.of((value >> 8) & 0xff, value & 0xff)

const concat = (...parts: ReadonlyArray<Uint8Array>): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let offset = 0

  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }

  return out
}

const HPKE_V1 = encoder.encode("HPKE-v1")
const KEM_SUITE_ID = concat(encoder.encode("KEM"), u16be(0x0020))
const HPKE_SUITE_ID = concat(encoder.encode("HPKE"), u16be(0x0020), u16be(0x0001), u16be(0x0002))
const PUSH_INFO_BYTES = encoder.encode(PUSH_INFO)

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

export const encodeHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

export const decodeHex = (hex: string): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(hex.length / 2)

  for (let i = 0; i < out.byteLength; i += 1) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)

  return out
}

export const sha256Hex = async (data: Uint8Array<ArrayBuffer>): Promise<string> =>
  encodeHex(new Uint8Array(await crypto.subtle.digest("SHA-256", data)))

export const randomPersonId = (): string => `p_${encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)))}`

export const parseAuthHeader = (header: string | null): ParsedAuth | null => {
  const match = header === null ? null : AUTH_PATTERN.exec(header.trim())

  if (match === null) return null
  const [, phoneId, tsText, sigText] = match
  const timestamp = Number(tsText)

  if (phoneId === undefined || sigText === undefined || !Number.isSafeInteger(timestamp)) return null

  try {
    const signature = decodeBase64(sigText)

    return signature.byteLength === 64 ? { phoneId, timestamp, signature } : null
  } catch {
    return null
  }
}

export const verifyPhoneSignature = async (input: VerifySignatureInput): Promise<boolean> => {
  if (Math.abs(input.nowSeconds - input.auth.timestamp) > MAX_SKEW_SECONDS) return false

  try {
    const bodyHash = await sha256Hex(input.body)

    const msg = encoder.encode(
      `vibest-account-v1\n${input.method}\n${input.path}\n${input.auth.timestamp}\n${bodyHash}`,
    )

    const key = await crypto.subtle.importKey("raw", decodeHex(input.linkKeyHex), { name: "Ed25519" }, false, [
      "verify",
    ])

    return await crypto.subtle.verify({ name: "Ed25519" }, key, input.auth.signature, msg)
  } catch {
    return false
  }
}

const hmacKey = (raw: Uint8Array<ArrayBuffer>, usage: "sign" | "verify") =>
  crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [usage])

export const signUnsubscribeToken = async (secret: string, personId: string): Promise<string> => {
  const mac = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      await hmacKey(encoder.encode(secret), "sign"),
      encoder.encode(`unsubscribe:${personId}`),
    ),
  )

  return `${personId}.${encodeBase64Url(mac)}`
}

export const verifyUnsubscribeToken = async (secret: string, token: string): Promise<string | null> => {
  const dot = token.indexOf(".")

  if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) return null
  const personId = token.slice(0, dot)
  const macText = token.slice(dot + 1)

  if (!PERSON_ID_PATTERN.test(personId) || !MAC_PATTERN.test(macText)) return null

  try {
    const ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(encoder.encode(secret), "verify"),
      decodeBase64(macText),
      encoder.encode(`unsubscribe:${personId}`),
    )

    return ok ? personId : null
  } catch {
    return null
  }
}

const hmac = async (key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(key, "sign"), data))

const lExtract = (
  suite: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  label: string,
  ikm: Uint8Array<ArrayBuffer>,
) => hmac(salt.byteLength === 0 ? ZERO_SALT : salt, concat(HPKE_V1, suite, encoder.encode(label), ikm))

const lExpand = async (
  suite: Uint8Array<ArrayBuffer>,
  prk: Uint8Array<ArrayBuffer>,
  label: string,
  info: Uint8Array<ArrayBuffer>,
  len: number,
) =>
  new Uint8Array(
    (await hmac(prk, concat(u16be(len), HPKE_V1, suite, encoder.encode(label), info, Uint8Array.of(1)))).subarray(
      0,
      len,
    ),
  )

export const sealPushNotification = async (sealKeyBase64: string, payloadJson: string): Promise<string> => {
  const recipientBytes = decodeBase64(sealKeyBase64)
  const rawPayload = encoder.encode(payloadJson)

  if (recipientBytes.byteLength !== KEY_BYTES || rawPayload.byteLength > PUSH_PLAINTEXT_BYTES)
    throw new Error("Invalid push input")
  const plaintext = new Uint8Array(PUSH_PLAINTEXT_BYTES)
  plaintext.fill(SPACE)
  plaintext.set(rawPayload)

  const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])

  if (pair instanceof CryptoKey) throw new Error("Expected X25519 key pair")
  const rawEnc = await crypto.subtle.exportKey("raw", pair.publicKey)

  if (!(rawEnc instanceof ArrayBuffer)) throw new Error("Expected raw X25519 public key")
  const enc = new Uint8Array(rawEnc)
  const peer = await crypto.subtle.importKey("raw", recipientBytes, { name: "X25519" }, false, [])
  const dh = new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: peer }, pair.privateKey, 256))

  if (dh.every((byte) => byte === 0)) throw new Error("Invalid shared secret")
  const eaePrk = await lExtract(KEM_SUITE_ID, EMPTY, "eae_prk", dh)
  const shared = await lExpand(KEM_SUITE_ID, eaePrk, "shared_secret", concat(enc, recipientBytes), KEY_BYTES)
  const pskIdHash = await lExtract(HPKE_SUITE_ID, EMPTY, "psk_id_hash", EMPTY)
  const infoHash = await lExtract(HPKE_SUITE_ID, EMPTY, "info_hash", PUSH_INFO_BYTES)
  const context = concat(Uint8Array.of(0x00), pskIdHash, infoHash)
  const secret = await lExtract(HPKE_SUITE_ID, shared, "secret", EMPTY)
  const key = await lExpand(HPKE_SUITE_ID, secret, "key", context, KEY_BYTES)
  const nonce = await lExpand(HPKE_SUITE_ID, secret, "base_nonce", context, NONCE_BYTES)
  const aesKey = await crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["encrypt"])
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext))

  return encodeBase64(concat(enc, ciphertext))
}
