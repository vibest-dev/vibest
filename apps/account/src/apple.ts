import { createRemoteJWKSet, customFetch, importPKCS8, jwtVerify, SignJWT } from "jose"

import { isString } from "./crypto.ts"

export const APPLE_ISSUER = "https://appleid.apple.com"
export const APPLE_AUDIENCE = "dev.vibest.mobile"
export const APPLE_JWKS_URL = "https://appleid.apple.com/auth/keys"
export const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token"
export const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke"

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

const isNotificationEvent = (value: unknown): value is AppleNotificationEvent =>
  value instanceof Object &&
  Object.prototype.toString.call(value) === "[object Object]" &&
  "type" in value &&
  "sub" in value &&
  nonEmpty(value.type) &&
  nonEmpty(value.sub)

const signClientSecret = async (config: AppleConfig, nowSeconds: number): Promise<string> => {
  const key = await importPKCS8(config.APPLE_KEY.replaceAll("\\n", "\n"), "ES256")

  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: config.APPLE_KEY_ID })
    .setIssuer(config.APPLE_TEAM_ID)
    .setSubject(APPLE_AUDIENCE)
    .setAudience(APPLE_ISSUER)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + CLIENT_SECRET_TTL_SECONDS)
    .sign(key)
}

export const createAppleClient = (fetcher: FetchLike, now: () => number, cooldownDuration = 30_000) => {
  const jwks = createRemoteJWKSet(new URL(APPLE_JWKS_URL), {
    cooldownDuration,
    [customFetch]: (url, init) => fetcher(url, init),
  })

  const verifyJwt = async (token: string, requireExp: boolean): Promise<VerifiedAppleJwt | null> => {
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: APPLE_ISSUER,
        audience: APPLE_AUDIENCE,
        algorithms: ["RS256"],
        currentDate: new Date(now()),
        ...(requireExp && { requiredClaims: ["exp"] }),
      })

      const emailOk = payload.email_verified !== false && payload.email_verified !== "false"
      let events: AppleNotificationEvent | null = null

      if (isString(payload.events)) {
        try {
          const parsed = JSON.parse(payload.events)

          if (isNotificationEvent(parsed)) events = { type: parsed.type, sub: parsed.sub }
        } catch {}
      } else if (isNotificationEvent(payload.events)) {
        events = { type: payload.events.type, sub: payload.events.sub }
      }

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
      const clientSecret = await signClientSecret(config, Math.floor(now() / 1000))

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

      if (Object.prototype.toString.call(data) !== "[object Object]" || !nonEmpty(data.id_token)) return "invalid_code"
      const verified = await verifyJwt(data.id_token, true)

      if (verified === null || verified.sub !== expectedAppleId) return "invalid_code"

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
