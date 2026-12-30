import { p256 } from "@noble/curves/nist.js"

const APNS_ORIGIN = "https://api.push.apple.com"
const APNS_TOPIC = "dev.vibest.mobile"
const APNS_TTL_SECONDS = 86_400
const JWT_WINDOW_SECONDS = 45 * 60
const MAX_BODY_BYTES = 4096
const SEALED_LENGTH = 2796
const TOKEN_PATTERN = /^(?:[0-9a-fA-F]{2}){32,128}$/
const SEALED_PATTERN = /^(?:[A-Za-z0-9+/]{2794,2796}|[A-Za-z0-9_-]{2794,2796})={0,2}$/
const encoder = new TextEncoder()

export interface Env {
  readonly APNS_KEY: string
  readonly APNS_KEY_ID: string
  readonly APNS_TEAM_ID: string
  readonly PHONE_LIMIT: RateLimit
  readonly CLIENT_LIMIT: RateLimit
}

export interface ApnsFetchInit {
  readonly method: "POST"
  readonly headers: Record<string, string>
  readonly body: string
}

export type ApnsFetch = (url: string, init: ApnsFetchInit) => Promise<Response>

export interface RelayOptions {
  readonly fetch?: ApnsFetch
  readonly now?: () => number
}

const isString = (value: unknown): value is string => Object.prototype.toString.call(value) === "[object String]"

const reply = (status: number, error?: string, extra?: Record<string, string>): Response => {
  const headers = new Headers(extra)
  headers.set("cache-control", "no-store")

  if (error !== undefined) headers.set("content-type", "application/json")

  return new Response(error === undefined ? null : JSON.stringify({ error }), { status, headers })
}

const encodeBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")

const decodeBase64 = (encoded: string): Uint8Array => {
  const normalized = encoded.replaceAll("-", "+").replaceAll("_", "/")

  return Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), (ch) => ch.charCodeAt(0))
}

const sha256Hex = async (text: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text))), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")

const readBody = async (request: Request): Promise<string | null> => {
  const declared = Number(request.headers.get("content-length"))

  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    await request.body?.cancel()

    return null
  }

  if (request.body === null) return ""
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    if (!(next.value instanceof Uint8Array) || (total += next.value.byteLength) > MAX_BODY_BYTES) {
      await reader.cancel()

      return null
    }

    chunks.push(next.value)
  }

  return new Blob(chunks).text()
}

const parsePushRequest = (raw: string): { readonly token: string; readonly sealed: string } | null => {
  try {
    const value = JSON.parse(raw)

    if (Object.prototype.toString.call(value) !== "[object Object]" || Object.keys(value).length !== 2) return null

    const { token, sealed } = value

    if (
      !Object.hasOwn(value, "token") ||
      !Object.hasOwn(value, "sealed") ||
      !isString(token) ||
      !isString(sealed) ||
      !TOKEN_PATTERN.test(token) ||
      sealed.length !== SEALED_LENGTH ||
      !SEALED_PATTERN.test(sealed)
    )
      return null

    return { token: token.toLowerCase(), sealed }
  } catch {
    return null
  }
}

const parseApnsReason = (raw: string): string | null => {
  try {
    const value = JSON.parse(raw)

    return Object.prototype.toString.call(value) === "[object Object]" && isString(value.reason) ? value.reason : null
  } catch {
    return null
  }
}

const signApnsJwt = async (env: Env, issuedAt: number): Promise<string> => {
  const body = env.APNS_KEY.replaceAll("\\n", "\n")
    .replace(/-----(?:BEGIN|END) [^-]+-----/g, "")
    .replaceAll(/\s+/g, "")

  const key = await crypto.subtle.importKey("pkcs8", decodeBase64(body), { name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
  ])

  const jwk = await crypto.subtle.exportKey("jwk", key)

  if (jwk instanceof ArrayBuffer || jwk.d === undefined) throw new Error("Invalid APNs signing key")
  const raw = decodeBase64(jwk.d)
  const secret = new Uint8Array(32)
  secret.set(raw, 32 - raw.length)
  const header = encodeBase64Url(encoder.encode(JSON.stringify({ alg: "ES256", kid: env.APNS_KEY_ID })))
  const claims = encodeBase64Url(encoder.encode(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: issuedAt })))
  const input = `${header}.${claims}`
  const sig = p256.sign(encoder.encode(input), secret, { prehash: true, lowS: true, format: "compact" })

  return `${input}.${encodeBase64Url(sig)}`
}

export const createRelay = (options: RelayOptions = {}) => {
  const fetcher: ApnsFetch = options.fetch ?? fetch
  const now = options.now ?? Date.now
  let cachedToken: { readonly key: string; readonly jwt: string } | undefined

  const getApnsJwt = async (env: Env, issuedAt: number): Promise<string> => {
    const cacheKey = `${issuedAt}:${env.APNS_KEY_ID}:${env.APNS_TEAM_ID}:${env.APNS_KEY}`

    if (cachedToken?.key === cacheKey) return cachedToken.jwt
    const jwt = await signApnsJwt(env, issuedAt)
    cachedToken = { key: cacheKey, jwt }

    return jwt
  }

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      if (new URL(request.url).pathname !== "/apns") return reply(404)

      if (request.method !== "POST") return reply(405, undefined, { allow: "POST" })

      const rawIp = request.headers.get("CF-Connecting-IP")?.trim()
      const clientKey = rawIp !== undefined && rawIp !== "" ? rawIp : "unknown"

      if (!(await env.CLIENT_LIMIT.limit({ key: clientKey })).success)
        return reply(429, "rate_limited", { "retry-after": "60" })

      const rawBody = await readBody(request)

      if (rawBody === null) return reply(413, "payload_too_large")

      const payload = parsePushRequest(rawBody)

      if (payload === null) return reply(400, "bad_request")

      if (!(await env.PHONE_LIMIT.limit({ key: await sha256Hex(payload.token) })).success)
        return reply(429, "rate_limited", { "retry-after": "60" })

      const nowSeconds = Math.floor(now() / 1000)
      const issuedAt = Math.floor(nowSeconds / JWT_WINDOW_SECONDS) * JWT_WINDOW_SECONDS
      let apnsResponse: Response

      try {
        const jwt = await getApnsJwt(env, issuedAt)

        apnsResponse = await fetcher(`${APNS_ORIGIN}/3/device/${payload.token}`, {
          method: "POST",
          headers: {
            authorization: `bearer ${jwt}`,
            "apns-topic": APNS_TOPIC,
            "apns-push-type": "alert",
            "apns-expiration": String(nowSeconds + APNS_TTL_SECONDS),
            "apns-priority": "10",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            aps: {
              alert: { title: "Vibest", body: "An agent needs you" },
              sound: "default",
              "mutable-content": 1,
            },
            sealed: payload.sealed,
          }),
        })
      } catch {
        return reply(503, "retry")
      }

      if (apnsResponse.status === 400)
        return parseApnsReason(await apnsResponse.text()) === "BadDeviceToken"
          ? reply(410, "gone")
          : reply(503, "retry")

      await apnsResponse.body?.cancel()

      if (apnsResponse.status === 200) return reply(204)

      return apnsResponse.status === 410 ? reply(410, "gone") : reply(503, "retry")
    },
  }
}

export default createRelay() satisfies ExportedHandler<Env>
