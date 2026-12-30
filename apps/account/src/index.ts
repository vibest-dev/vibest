import { type AppleConfig, createAppleClient, type FetchLike } from "./apple.ts"
import {
  decodeHex,
  decoder,
  encodeBase64,
  HEX_32_PATTERN,
  isBoolean,
  isString,
  parseAuthHeader,
  PUSH_TOKEN_PATTERN,
  randomPersonId,
  SEAL_KEY_PATTERN,
  sealPushNotification,
  sha256Hex,
  verifyPhoneSignature,
  verifyUnsubscribeToken,
} from "./crypto.ts"

export { signUnsubscribeToken } from "./crypto.ts"

export const PUSH_RELAY_URL = "https://push.vibest.dev/apns"

const LETTER_BYTES = 4096
const MAX_JSON_BYTES = 16_384
const RENEW_INTERVAL_DAYS = 7
const RETENTION_DAYS = 30
const DAY_MS = 86_400_000
const PHONE_ROUTE = /^\/phones\/([0-9a-f]{64})$/
const LETTERS_ROUTE = /^\/phones\/([0-9a-f]{64})\/letters$/
const SIGNIN_KEYS = new Set(["identityToken", "linkKey", "sealKey", "pushToken", "news"])
const RENEW_KEYS = new Set(["pushToken", "news"])

const RING_PAYLOAD = JSON.stringify({
  title: "Vibest",
  body: "A new device wants your computers",
  environmentId: "",
  screen: "devices",
})

export interface Env extends AppleConfig {
  readonly DB: D1Database
  readonly NEWS_SECRET: string
}

export interface AccountOptions {
  readonly fetch?: FetchLike
  readonly now?: () => number
  readonly pushRelayUrl?: string
}

interface PersonRow {
  readonly id: string
  readonly apple_id: string
  readonly email: string | null
}

interface PhoneRow {
  readonly id: string
  readonly person_id: string
  readonly link_key: string
  readonly seal_key: string
  readonly push_token: string | null
  readonly seen_on: string
}

interface LetterRow {
  readonly id: number
  readonly sealed: ReadonlyArray<number> | Uint8Array | ArrayBuffer
}

const isoDateUtc = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

const daysBetween = (fromDay: string, toDay: string): number =>
  Math.floor((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS)

const reply = (status: number, json?: string, extra?: Record<string, string>): Response => {
  const headers = new Headers(extra)
  headers.set("cache-control", "no-store")

  if (json !== undefined) headers.set("content-type", "application/json")

  return new Response(json ?? null, { status, headers })
}

const err = (status: number, error: string): Response => reply(status, JSON.stringify({ error }))

const textReply = (status: number, text: string): Response =>
  new Response(text, {
    status,
    headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  })

const readBodyBytes = async (request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> => {
  const declared = Number(request.headers.get("content-length"))

  if (Number.isFinite(declared) && declared > maxBytes) {
    await request.body?.cancel()

    return null
  }

  if (request.body === null) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    if (!(next.value instanceof Uint8Array) || (total += next.value.byteLength) > maxBytes) {
      await reader.cancel()

      return null
    }

    chunks.push(next.value)
  }

  const out = new Uint8Array(total)
  let offset = 0

  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }

  return out
}

const normalizePushToken = (
  present: boolean,
  raw: string | null | undefined,
): { readonly ok: true; readonly value: string | null | undefined } | { readonly ok: false } => {
  if (!present || raw === undefined) return { ok: true, value: undefined }

  if (raw === null) return { ok: true, value: null }

  return PUSH_TOKEN_PATTERN.test(raw) ? { ok: true, value: raw.toLowerCase() } : { ok: false }
}

const parseSignIn = (bytes: Uint8Array<ArrayBuffer>) => {
  try {
    const value = JSON.parse(decoder.decode(bytes))

    if (
      Object.prototype.toString.call(value) !== "[object Object]" ||
      Object.keys(value).some((key) => !SIGNIN_KEYS.has(key))
    )
      return null
    const { identityToken, linkKey, sealKey, pushToken, news } = value

    if (!isString(identityToken) || identityToken === "" || !isString(linkKey) || !isString(sealKey)) return null
    const normalizedLinkKey = linkKey.toLowerCase()

    if (!HEX_32_PATTERN.test(normalizedLinkKey) || !SEAL_KEY_PATTERN.test(sealKey)) return null

    if (news !== undefined && !isBoolean(news)) return null

    if (pushToken !== undefined && pushToken !== null && !isString(pushToken)) return null
    const token = normalizePushToken(Object.hasOwn(value, "pushToken"), pushToken)

    if (!token.ok) return null

    return { identityToken, linkKey: normalizedLinkKey, sealKey, pushToken: token.value, news: news === true }
  } catch {
    return null
  }
}

const parseRenew = (
  bytes: Uint8Array<ArrayBuffer>,
): { readonly pushToken: string | null | undefined; readonly news: false | undefined } | null => {
  try {
    const value = JSON.parse(decoder.decode(bytes))

    if (
      Object.prototype.toString.call(value) !== "[object Object]" ||
      Object.keys(value).some((key) => !RENEW_KEYS.has(key))
    )
      return null
    const { pushToken, news } = value

    if (pushToken !== undefined && pushToken !== null && !isString(pushToken)) return null
    const token = normalizePushToken(Object.hasOwn(value, "pushToken"), pushToken)

    if (!token.ok || (news !== undefined && news !== false)) return null

    return { pushToken: token.value, news: news === false ? false : undefined }
  } catch {
    return null
  }
}

const blobToBytes = (sealed: ReadonlyArray<number> | Uint8Array | ArrayBuffer): Uint8Array =>
  sealed instanceof Uint8Array
    ? sealed
    : sealed instanceof ArrayBuffer
      ? new Uint8Array(sealed)
      : Uint8Array.from(sealed)

export const createAccount = (options: AccountOptions = {}) => {
  const fetcher: FetchLike = options.fetch ?? fetch
  const now = options.now ?? Date.now
  const pushRelayUrl = options.pushRelayUrl ?? PUSH_RELAY_URL
  const apple = createAppleClient(fetcher, now)

  const readAuth = async (
    request: Request,
    env: Env,
    path: string,
    maxBytes: number,
  ): Promise<{ readonly caller: PhoneRow; readonly body: Uint8Array<ArrayBuffer> } | Response> => {
    const body = await readBodyBytes(request, maxBytes)

    if (body === null) return err(413, "payload_too_large")
    const auth = parseAuthHeader(request.headers.get("authorization"))

    if (auth === null) return err(401, "unauthorized")

    const caller = await env.DB.prepare(
      "SELECT id, person_id, link_key, seal_key, push_token, seen_on FROM phone WHERE id = ?",
    )
      .bind(auth.phoneId)
      .first<PhoneRow>()

    if (
      caller === null ||
      !(await verifyPhoneSignature({
        auth,
        linkKeyHex: caller.link_key,
        method: request.method,
        path,
        body,
        nowSeconds: Math.floor(now() / 1000),
      }))
    )
      return err(401, "unauthorized")

    return { caller, body }
  }

  const handleSignIn = async (request: Request, env: Env, path: string): Promise<Response> => {
    const body = await readBodyBytes(request, MAX_JSON_BYTES)

    if (body === null) return err(413, "payload_too_large")
    const payload = parseSignIn(body)

    if (payload === null) return err(400, "bad_request")
    const phoneId = await sha256Hex(decodeHex(payload.linkKey))
    const auth = parseAuthHeader(request.headers.get("authorization"))

    if (
      auth === null ||
      auth.phoneId !== phoneId ||
      !(await verifyPhoneSignature({
        auth,
        linkKeyHex: payload.linkKey,
        method: request.method,
        path,
        body,
        nowSeconds: Math.floor(now() / 1000),
      }))
    )
      return err(401, "unauthorized")

    const claims = await apple.verifyJwt(payload.identityToken, true)

    if (claims === null || claims.sub === null || claims.nonce !== phoneId) return err(401, "invalid_token")

    const today = isoDateUtc(now())

    const existingPerson = await env.DB.prepare("SELECT id, apple_id, email FROM person WHERE apple_id = ?")
      .bind(claims.sub)
      .first<PersonRow>()

    const existingPhone = await env.DB.prepare(
      "SELECT id, person_id, link_key, seal_key, push_token, seen_on FROM phone WHERE id = ?",
    )
      .bind(phoneId)
      .first<PhoneRow>()

    const personId = existingPerson?.id ?? randomPersonId()
    const newsEmail = payload.news && claims.email !== null ? claims.email : null
    const statements: D1PreparedStatement[] = []

    if (existingPerson === null) {
      statements.push(
        env.DB.prepare("INSERT INTO person (id, apple_id, email, news_on, created_on) VALUES (?, ?, ?, ?, ?)").bind(
          personId,
          claims.sub,
          newsEmail,
          newsEmail === null ? null : today,
          today,
        ),
      )
    } else if (newsEmail !== null) {
      statements.push(
        env.DB.prepare("UPDATE person SET email = ?, news_on = ? WHERE id = ?").bind(newsEmail, today, personId),
      )
    }

    if (existingPhone !== null && existingPhone.person_id === personId) {
      const nextToken = payload.pushToken === undefined ? existingPhone.push_token : payload.pushToken
      const nextSeen = daysBetween(existingPhone.seen_on, today) >= RENEW_INTERVAL_DAYS ? today : existingPhone.seen_on

      statements.push(
        env.DB.prepare("UPDATE phone SET link_key = ?, seal_key = ?, push_token = ?, seen_on = ? WHERE id = ?").bind(
          payload.linkKey,
          payload.sealKey,
          nextToken,
          nextSeen,
          phoneId,
        ),
      )
    } else {
      if (existingPhone !== null) statements.push(env.DB.prepare("DELETE FROM phone WHERE id = ?").bind(phoneId))

      statements.push(
        env.DB.prepare(
          "INSERT INTO phone (id, person_id, link_key, seal_key, push_token, seen_on) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(phoneId, personId, payload.linkKey, payload.sealKey, payload.pushToken ?? null, today),
      )
    }

    await env.DB.batch(statements)

    return reply(
      200,
      JSON.stringify({ personId, phoneId, news: (newsEmail ?? existingPerson?.email ?? null) !== null }),
    )
  }

  const handleReadPhones = async (request: Request, env: Env, path: string): Promise<Response> => {
    const auth = await readAuth(request, env, path, 0)

    if (auth instanceof Response) return auth

    const phonesRes = await env.DB.prepare(
      "SELECT id, person_id, link_key, seal_key, push_token, seen_on FROM phone WHERE person_id = ? ORDER BY id",
    )
      .bind(auth.caller.person_id)
      .all<PhoneRow>()

    const lettersRes = await env.DB.prepare("DELETE FROM letter WHERE phone_id = ? RETURNING id, sealed")
      .bind(auth.caller.id)
      .all<LetterRow>()

    const phones = phonesRes.results.map((row) => ({
      id: row.id,
      linkKey: row.link_key,
      sealKey: row.seal_key,
      canRing: row.push_token !== null,
      seenOn: row.seen_on,
    }))

    const letters = [...lettersRes.results]
      .sort((a, b) => a.id - b.id)
      .map((row) => ({ id: row.id, sealed: encodeBase64(blobToBytes(row.sealed)) }))

    return reply(200, JSON.stringify({ phones, letters }))
  }

  const handleSendLetter = async (request: Request, env: Env, path: string, recipientId: string): Promise<Response> => {
    const auth = await readAuth(request, env, path, LETTER_BYTES)

    if (auth instanceof Response) return auth

    if (auth.body.byteLength !== LETTER_BYTES || recipientId === auth.caller.id) return err(400, "bad_request")

    const recipient = await env.DB.prepare("SELECT id, seal_key, push_token FROM phone WHERE id = ? AND person_id = ?")
      .bind(recipientId, auth.caller.person_id)
      .first<{ readonly id: string; readonly seal_key: string; readonly push_token: string | null }>()

    if (recipient === null) return err(404, "not_found")

    const inserted = await env.DB.prepare("INSERT INTO letter (phone_id, sealed) VALUES (?, ?) RETURNING id")
      .bind(recipient.id, auth.body)
      .first<{ readonly id: number }>()

    if (recipient.push_token !== null) {
      try {
        const sealed = await sealPushNotification(recipient.seal_key, RING_PAYLOAD)

        const res = await fetcher(pushRelayUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: recipient.push_token, sealed }),
        })

        await res.body?.cancel()

        if (res.status === 410)
          await env.DB.prepare("UPDATE phone SET push_token = NULL WHERE id = ?").bind(recipient.id).run()
      } catch {}
    }

    return reply(201, JSON.stringify({ id: inserted?.id ?? 0 }))
  }

  const handleRenewPhone = async (request: Request, env: Env, path: string): Promise<Response> => {
    const auth = await readAuth(request, env, path, MAX_JSON_BYTES)

    if (auth instanceof Response) return auth
    const payload = parseRenew(auth.body)

    if (payload === null) return err(400, "bad_request")
    const today = isoDateUtc(now())
    const nextToken = payload.pushToken === undefined ? auth.caller.push_token : payload.pushToken
    const nextSeen = daysBetween(auth.caller.seen_on, today) >= RENEW_INTERVAL_DAYS ? today : auth.caller.seen_on
    const statements: D1PreparedStatement[] = []

    if (nextToken !== auth.caller.push_token || nextSeen !== auth.caller.seen_on)
      statements.push(
        env.DB.prepare("UPDATE phone SET push_token = ?, seen_on = ? WHERE id = ?").bind(
          nextToken,
          nextSeen,
          auth.caller.id,
        ),
      )

    if (payload.news === false)
      statements.push(
        env.DB.prepare("UPDATE person SET email = NULL, news_on = NULL WHERE id = ?").bind(auth.caller.person_id),
      )

    if (statements.length > 0) await env.DB.batch(statements)

    return reply(200, JSON.stringify({ seenOn: nextSeen, canRing: nextToken !== null }))
  }

  const handleRemovePhone = async (request: Request, env: Env, path: string, targetId: string): Promise<Response> => {
    const auth = await readAuth(request, env, path, 0)

    if (auth instanceof Response) return auth

    const result = await env.DB.prepare("DELETE FROM phone WHERE id = ? AND person_id = ?")
      .bind(targetId, auth.caller.person_id)
      .run()

    return (result.meta.changes ?? 0) === 0 ? err(404, "not_found") : reply(204)
  }

  const handleDeleteAccount = async (request: Request, env: Env, path: string): Promise<Response> => {
    const auth = await readAuth(request, env, path, MAX_JSON_BYTES)

    if (auth instanceof Response) return auth
    let code: string | null = null

    try {
      const value = JSON.parse(decoder.decode(auth.body))

      if (
        Object.prototype.toString.call(value) === "[object Object]" &&
        Object.keys(value).length === 1 &&
        isString(value.authorizationCode) &&
        value.authorizationCode !== "" &&
        value.authorizationCode.length <= 2048
      )
        code = value.authorizationCode
    } catch {}

    if (code === null) return err(400, "bad_request")

    const person = await env.DB.prepare("SELECT apple_id FROM person WHERE id = ?")
      .bind(auth.caller.person_id)
      .first<{ readonly apple_id: string }>()

    if (person === null) return err(404, "not_found")
    const revoked = await apple.revokeByCode(env, code, person.apple_id)

    if (revoked === "invalid_code") return err(400, "invalid_apple_code")

    if (revoked === "upstream_error") return err(503, "retry")
    await env.DB.prepare("DELETE FROM person WHERE id = ?").bind(auth.caller.person_id).run()

    return reply(204)
  }

  const handleAppleNotifications = async (request: Request, env: Env): Promise<Response> => {
    const body = await readBodyBytes(request, MAX_JSON_BYTES)

    if (body === null) return err(413, "payload_too_large")
    let jwt: string | null = null

    try {
      const value = JSON.parse(decoder.decode(body))

      if (
        Object.prototype.toString.call(value) === "[object Object]" &&
        isString(value.payload) &&
        value.payload !== ""
      )
        jwt = value.payload
    } catch {}

    if (jwt === null) return err(400, "bad_request")
    const verified = await apple.verifyJwt(jwt, false)

    if (verified === null || verified.events === null) return err(401, "invalid_token")
    const { type, sub } = verified.events

    if (type === "consent-revoked" || type === "account-delete" || type === "account-deleted")
      await env.DB.prepare("DELETE FROM person WHERE apple_id = ?").bind(sub).run()
    else if (type === "email-disabled")
      await env.DB.prepare("UPDATE person SET email = NULL, news_on = NULL WHERE apple_id = ?").bind(sub).run()

    return reply(200)
  }

  const handleUnsubscribe = async (request: Request, env: Env, url: URL): Promise<Response> => {
    let token = url.searchParams.get("token")

    if (token === null && request.method === "POST") {
      const body = await readBodyBytes(request, MAX_JSON_BYTES)

      if (body === null) return err(413, "payload_too_large")
      token = new URLSearchParams(decoder.decode(body)).get("token")
    }

    const personId = token === null ? null : await verifyUnsubscribeToken(env.NEWS_SECRET, token)

    if (personId === null) return textReply(400, "Invalid link.")
    await env.DB.prepare("UPDATE person SET email = NULL, news_on = NULL WHERE id = ?").bind(personId).run()

    return textReply(200, "News switched off.")
  }

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url)
      const path = url.pathname

      if (path === "/signin")
        return request.method === "POST" ? handleSignIn(request, env, path) : reply(405, undefined, { allow: "POST" })

      if (path === "/phones")
        return request.method === "GET" ? handleReadPhones(request, env, path) : reply(405, undefined, { allow: "GET" })

      if (path === "/phone")
        return request.method === "PATCH"
          ? handleRenewPhone(request, env, path)
          : reply(405, undefined, { allow: "PATCH" })

      if (path === "/account")
        return request.method === "DELETE"
          ? handleDeleteAccount(request, env, path)
          : reply(405, undefined, { allow: "DELETE" })

      if (path === "/apple/notifications")
        return request.method === "POST"
          ? handleAppleNotifications(request, env)
          : reply(405, undefined, { allow: "POST" })

      if (path === "/unsubscribe")
        return request.method === "GET" || request.method === "POST"
          ? handleUnsubscribe(request, env, url)
          : reply(405, undefined, { allow: "GET, POST" })

      const lettersMatch = LETTERS_ROUTE.exec(path)

      if (lettersMatch?.[1] !== undefined)
        return request.method === "POST"
          ? handleSendLetter(request, env, path, lettersMatch[1])
          : reply(405, undefined, { allow: "POST" })

      const phoneMatch = PHONE_ROUTE.exec(path)

      if (phoneMatch?.[1] !== undefined)
        return request.method === "DELETE"
          ? handleRemovePhone(request, env, path, phoneMatch[1])
          : reply(405, undefined, { allow: "DELETE" })

      return err(404, "not_found")
    },

    async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
      const cutoffDay = isoDateUtc(now() - RETENTION_DAYS * DAY_MS)

      await env.DB.batch([
        env.DB.prepare("DELETE FROM phone WHERE seen_on <= ?").bind(cutoffDay),
        env.DB.prepare(
          "DELETE FROM person WHERE email IS NULL AND news_on IS NULL AND NOT EXISTS (SELECT 1 FROM phone WHERE phone.person_id = person.id)",
        ),
      ])
    },
  }
}

export default createAccount() satisfies ExportedHandler<Env>
