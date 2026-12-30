export const HEX_32_PATTERN = /^[0-9a-f]{64}$/
export const SEAL_KEY_PATTERN = /^[A-Za-z0-9+/]{43}=$/
export const PUSH_TOKEN_PATTERN = /^(?:[0-9a-fA-F]{2}){32,128}$/
export const LETTER_SEALED_PATTERN = /^[A-Za-z0-9+/]{5462}==$/
export const RING_SEALED_PATTERN = /^[A-Za-z0-9+/]{2795}=$/

const AUTH_PATTERN = /^Ed25519 ([0-9a-f]{64})\.(\d{1,12})\.([A-Za-z0-9_-]{86})$/
const PERSON_ID_PATTERN = /^p_[A-Za-z0-9_-]{16,64}$/
const MAC_PATTERN = /^[A-Za-z0-9_-]{43}$/
const MAX_SKEW_SECONDS = 300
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

const hmacKey = (secret: string, usage: "sign" | "verify") =>
  crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage])

export const signUnsubscribeToken = async (secret: string, personId: string): Promise<string> => {
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(`unsubscribe:${personId}`)),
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
      await hmacKey(secret, "verify"),
      decodeBase64(macText),
      encoder.encode(`unsubscribe:${personId}`),
    )

    return ok ? personId : null
  } catch {
    return null
  }
}
