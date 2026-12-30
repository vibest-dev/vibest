import { decodeBase64, decoder, encodeBase64Url, encoder, isString } from "./crypto.ts"

export const APPLE_ISSUER = "https://appleid.apple.com"
export const APPLE_AUDIENCE = "dev.vibest.mobile"
export const APPLE_JWKS_URL = "https://appleid.apple.com/auth/keys"
export const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token"
export const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke"

const JWKS_TTL_MS = 3_600_000
const CLIENT_SECRET_TTL_SECONDS = 300

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface AppleConfig {
  readonly APPLE_KEY: string
  readonly APPLE_KEY_ID: string
  readonly APPLE_TEAM_ID: string
}

export interface AppleNotificationEvent {
  readonly type: string
  readonly sub: string
}

export interface VerifiedAppleJwt {
  readonly sub: string | null
  readonly email: string | null
  readonly nonce: string | null
  readonly events: AppleNotificationEvent | null
}

export type RevokeResult = "ok" | "invalid_code" | "upstream_error"

const nonEmpty = (value: unknown): value is string => isString(value) && value !== ""

const parseEvent = (raw: string): AppleNotificationEvent | null => {
  try {
    const value = JSON.parse(raw)

    return Object.prototype.toString.call(value) === "[object Object]" && nonEmpty(value.type) && nonEmpty(value.sub)
      ? { type: value.type, sub: value.sub }
      : null
  } catch {
    return null
  }
}

const parseJwks = (text: string): ReadonlyMap<string, JsonWebKey> | null => {
  try {
    const value = JSON.parse(text)

    if (Object.prototype.toString.call(value) !== "[object Object]" || !Array.isArray(value.keys)) return null
    const keys = new Map<string, JsonWebKey>()

    for (const item of value.keys) {
      if (
        Object.prototype.toString.call(item) === "[object Object]" &&
        item.kty === "RSA" &&
        nonEmpty(item.kid) &&
        isString(item.n) &&
        isString(item.e) &&
        (item.alg === undefined || item.alg === "RS256")
      )
        keys.set(item.kid, { kty: "RSA", n: item.n, e: item.e, alg: "RS256", ext: true })
    }

    return keys
  } catch {
    return null
  }
}

const signAppleClientSecret = async (config: AppleConfig, nowSeconds: number): Promise<string> => {
  const pem = config.APPLE_KEY.replaceAll("\\n", "\n")
    .replace(/-----(?:BEGIN|END) [^-]+-----/g, "")
    .replaceAll(/\s+/g, "")

  const key = await crypto.subtle.importKey("pkcs8", decodeBase64(pem), { name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
  ])

  const header = encodeBase64Url(encoder.encode(JSON.stringify({ alg: "ES256", kid: config.APPLE_KEY_ID })))

  const claims = encodeBase64Url(
    encoder.encode(
      JSON.stringify({
        iss: config.APPLE_TEAM_ID,
        iat: nowSeconds,
        exp: nowSeconds + CLIENT_SECRET_TTL_SECONDS,
        aud: APPLE_ISSUER,
        sub: APPLE_AUDIENCE,
      }),
    ),
  )

  const input = `${header}.${claims}`
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(input)))

  return `${input}.${encodeBase64Url(sig)}`
}

export const createAppleClient = (fetcher: FetchLike, now: () => number) => {
  let cachedJwks: { readonly expiresAt: number; readonly keys: ReadonlyMap<string, JsonWebKey> } | undefined

  const findJwk = async (kid: string): Promise<JsonWebKey | null> => {
    if (cachedJwks !== undefined && now() < cachedJwks.expiresAt) {
      const hit = cachedJwks.keys.get(kid)

      if (hit !== undefined) return hit
    }

    try {
      const response = await fetcher(APPLE_JWKS_URL, { method: "GET" })

      if (!response.ok) return null
      const keys = parseJwks(await response.text())

      if (keys === null) return null
      cachedJwks = { expiresAt: now() + JWKS_TTL_MS, keys }

      return keys.get(kid) ?? null
    } catch {
      return null
    }
  }

  const verifyJwt = async (token: string, requireExp: boolean): Promise<VerifiedAppleJwt | null> => {
    const parts = token.split(".")

    if (parts.length !== 3) return null
    const [head, body, sig] = parts

    if (head === undefined || body === undefined || sig === undefined) return null

    try {
      const header = JSON.parse(decoder.decode(decodeBase64(head)))
      const payload = JSON.parse(decoder.decode(decodeBase64(body)))

      if (
        Object.prototype.toString.call(header) !== "[object Object]" ||
        header.alg !== "RS256" ||
        !nonEmpty(header.kid) ||
        Object.prototype.toString.call(payload) !== "[object Object]"
      )
        return null

      if (payload.iss !== APPLE_ISSUER || payload.aud !== APPLE_AUDIENCE) return null

      const nowSeconds = Math.floor(now() / 1000)
      const expValid = Number.isFinite(payload.exp) && Number(payload.exp) > nowSeconds

      if (requireExp ? !expValid : payload.exp !== undefined && !expValid) return null

      const jwk = await findJwk(header.kid)

      if (jwk === null) return null

      const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, [
        "verify",
      ])

      const valid = await crypto.subtle.verify(
        { name: "RSASSA-PKCS1-v1_5" },
        key,
        decodeBase64(sig),
        encoder.encode(`${head}.${body}`),
      )

      if (!valid) return null

      const emailOk = payload.email_verified !== false && payload.email_verified !== "false"

      const events = isString(payload.events)
        ? parseEvent(payload.events)
        : Object.prototype.toString.call(payload.events) === "[object Object]" &&
            nonEmpty(payload.events.type) &&
            nonEmpty(payload.events.sub)
          ? { type: payload.events.type, sub: payload.events.sub }
          : null

      return {
        sub: nonEmpty(payload.sub) ? payload.sub : null,
        email: nonEmpty(payload.email) && emailOk ? payload.email : null,
        nonce: isString(payload.nonce) ? payload.nonce : null,
        events,
      }
    } catch {
      return null
    }
  }

  const revokeByCode = async (
    config: AppleConfig,
    authorizationCode: string,
    expectedAppleId: string,
  ): Promise<RevokeResult> => {
    try {
      const clientSecret = await signAppleClientSecret(config, Math.floor(now() / 1000))

      const tokenResponse = await fetcher(APPLE_TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: APPLE_AUDIENCE,
          client_secret: clientSecret,
          code: authorizationCode,
          grant_type: "authorization_code",
        }).toString(),
      })

      if (!tokenResponse.ok) {
        await tokenResponse.body?.cancel()

        return tokenResponse.status === 400 ? "invalid_code" : "upstream_error"
      }

      const data = JSON.parse(await tokenResponse.text())

      if (Object.prototype.toString.call(data) !== "[object Object]") return "upstream_error"

      if (nonEmpty(data.id_token)) {
        const verified = await verifyJwt(data.id_token, true)

        if (verified === null || verified.sub !== expectedAppleId) return "invalid_code"
      }

      const refresh = nonEmpty(data.refresh_token) ? data.refresh_token : null
      const token = refresh ?? (nonEmpty(data.access_token) ? data.access_token : null)

      if (token === null) return "upstream_error"

      const revokeResponse = await fetcher(APPLE_REVOKE_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: APPLE_AUDIENCE,
          client_secret: clientSecret,
          token,
          token_type_hint: refresh !== null ? "refresh_token" : "access_token",
        }).toString(),
      })

      await revokeResponse.body?.cancel()

      return revokeResponse.ok ? "ok" : "upstream_error"
    } catch {
      return "upstream_error"
    }
  }

  return { verifyJwt, revokeByCode }
}
