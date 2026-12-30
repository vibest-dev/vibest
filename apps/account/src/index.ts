import { type AppleConfig, createAppleClient, type FetchLike } from "./apple.ts"
import {
  decodeBase64,
  decodeHex,
  decoder,
  encodeBase64,
  HEX_32_PATTERN,
  isBoolean,
  isString,
  LETTER_SEALED_PATTERN,
  type ParsedAuth,
  parseAuthHeader,
  PUSH_TOKEN_PATTERN,
  randomPersonId,
  RING_SEALED_PATTERN,
  SEAL_KEY_PATTERN,
  sha256Hex,
  verifyPhoneSignature,
  verifyUnsubscribeToken,
} from "./crypto.ts"

export { signUnsubscribeToken } from "./crypto.ts"

export const PUSH_RELAY_URL = "https://push.vibest.dev/apns"

const MAX_BODY_BYTES = 16_384
const RENEW_INTERVAL_DAYS = 7
const RETENTION_DAYS = 30
const DAY_MS = 86_400_000
const SIGNIN_KEYS = new Set(["identityToken", "linkKey", "sealKey", "pushToken", "news"])
const LETTER_KEYS = new Set(["sealed", "ring"])
const RENEW_KEYS = new Set(["pushToken", "news"])
const DELETE_KEYS = new Set(["authorizationCode"])
const NOTICE_KEYS = new Set(["payload"])

export interface Env extends AppleConfig {
  readonly DB: D1Database
  readonly NEWS_SECRET: string
}

export interface AccountOptions {
  readonly fetch?: FetchLike
  readonly now?: () => number
}

interface PersonRow {
  readonly id: string
  readonly email: string | null
}

interface PhoneListRow {
  readonly id: string
  readonly link_key: string
  readonly seal_key: string
  readonly can_ring: number
  readonly seen_on: string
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

interface Route {
  readonly method: string
  readonly pattern: RegExp
  readonly handle: (request: Request, env: Env, url: URL, match: RegExpExecArray) => Promise<Response>
}

type FieldValue = string | boolean | null

const isoDateUtc = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

const daysBetween = (fromDay: string, toDay: string): number =>
  Math.floor((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS)

const noStore = (extra?: Record<string, string>): Headers => {
  const headers = new Headers(extra)
  headers.set("cache-control", "no-store")

  return headers
}

const emptyReply = (status: number, extra?: Record<string, string>): Response =>
  new Response(null, { status, headers: noStore(extra) })

const err = (status: number, error: string): Response => Response.json({ error }, { status, headers: noStore() })

const textReply = (status: number, text: string): Response =>
  new Response(text, { status, headers: noStore({ "content-type": "text/plain; charset=utf-8" }) })

const readBody = async (request: Request, maxBytes = MAX_BODY_BYTES): Promise<Uint8Array<ArrayBuffer> | null> => {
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

  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

const parseObject = (
  bytes: Uint8Array<ArrayBuffer>,
  allowed: ReadonlySet<string>,
): ReadonlyMap<string, FieldValue> | null => {
  try {
    const value = JSON.parse(decoder.decode(bytes))

    if (Object.prototype.toString.call(value) !== "[object Object]") return null
    const fields = new Map<string, FieldValue>()

    for (const [key, item] of Object.entries(value)) {
      if (!allowed.has(key) || (item !== null && !isString(item) && !isBoolean(item))) return null
      fields.set(key, item)
    }

    return fields
  } catch {
    return null
  }
}

const parsePushToken = (
  fields: ReadonlyMap<string, FieldValue>,
): { readonly ok: true; readonly value: string | null | undefined } | { readonly ok: false } => {
  if (!fields.has("pushToken")) return { ok: true, value: undefined }
  const raw = fields.get("pushToken")

  if (raw === null) return { ok: true, value: null }

  return isString(raw) && PUSH_TOKEN_PATTERN.test(raw) ? { ok: true, value: raw.toLowerCase() } : { ok: false }
}

const findPhone = (env: Env, id: string) =>
  env.DB.prepare("SELECT id, person_id, link_key, seal_key, push_token, seen_on FROM phone WHERE id = ?")
    .bind(id)
    .first<PhoneRow>()

const blobToBytes = (sealed: ReadonlyArray<number> | Uint8Array | ArrayBuffer): Uint8Array =>
  sealed instanceof Uint8Array
    ? sealed
    : sealed instanceof ArrayBuffer
      ? new Uint8Array(sealed)
      : Uint8Array.from(sealed)

export const createAccount = (options: AccountOptions = {}) => {
  const fetcher: FetchLike = options.fetch ?? fetch
  const now = options.now ?? Date.now
  const apple = createAppleClient(fetcher, now, options.fetch === undefined ? 30_000 : 0)

  const checkSignature = (
    request: Request,
    path: string,
    body: Uint8Array<ArrayBuffer>,
    auth: ParsedAuth,
    linkKeyHex: string,
  ) =>
    verifyPhoneSignature({
      auth,
      linkKeyHex,
      method: request.method,
      path,
      body,
      nowSeconds: Math.floor(now() / 1000),
    })

  const readAuth = async (
    request: Request,
    env: Env,
    path: string,
    maxBytes = MAX_BODY_BYTES,
  ): Promise<{ readonly caller: PhoneRow; readonly body: Uint8Array<ArrayBuffer> } | Response> => {
    const body = await readBody(request, maxBytes)

    if (body === null) return err(413, "payload_too_large")
    const auth = parseAuthHeader(request.headers.get("authorization"))

    if (auth === null) return err(401, "unauthorized")
    const caller = await findPhone(env, auth.phoneId)

    if (caller === null || !(await checkSignature(request, path, body, auth, caller.link_key)))
      return err(401, "unauthorized")

    return { caller, body }
  }

  const handleSignIn = async (request: Request, env: Env, url: URL): Promise<Response> => {
    const body = await readBody(request)

    if (body === null) return err(413, "payload_too_large")
    const fields = parseObject(body, SIGNIN_KEYS)

    if (fields === null) return err(400, "bad_request")
    const identityToken = fields.get("identityToken")
    const rawLinkKey = fields.get("linkKey")
    const sealKey = fields.get("sealKey")
    const news = fields.get("news")
    const pushToken = parsePushToken(fields)

    if (
      !isString(identityToken) ||
      identityToken === "" ||
      !isString(rawLinkKey) ||
      !isString(sealKey) ||
      !SEAL_KEY_PATTERN.test(sealKey) ||
      (news !== undefined && !isBoolean(news)) ||
      !pushToken.ok
    )
      return err(400, "bad_request")
    const linkKey = rawLinkKey.toLowerCase()

    if (!HEX_32_PATTERN.test(linkKey)) return err(400, "bad_request")
    const phoneId = await sha256Hex(decodeHex(linkKey))
    const auth = parseAuthHeader(request.headers.get("authorization"))

    if (
      auth === null ||
      auth.phoneId !== phoneId ||
      !(await checkSignature(request, url.pathname, body, auth, linkKey))
    )
      return err(401, "unauthorized")

    const claims = await apple.verifyJwt(identityToken, true)

    if (claims === null || claims.sub === null || claims.nonce !== phoneId) return err(401, "invalid_token")

    const today = isoDateUtc(now())

    const existingPerson = await env.DB.prepare("SELECT id, email FROM person WHERE apple_id = ?")
      .bind(claims.sub)
      .first<PersonRow>()

    const existingPhone = await findPhone(env, phoneId)
    const personId = existingPerson?.id ?? randomPersonId()
    const newsEmail = news === true && claims.email !== null ? claims.email : null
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
      const nextToken = pushToken.value === undefined ? existingPhone.push_token : pushToken.value
      const nextSeen = daysBetween(existingPhone.seen_on, today) >= RENEW_INTERVAL_DAYS ? today : existingPhone.seen_on

      statements.push(
        env.DB.prepare("UPDATE phone SET link_key = ?, seal_key = ?, push_token = ?, seen_on = ? WHERE id = ?").bind(
          linkKey,
          sealKey,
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
        ).bind(phoneId, personId, linkKey, sealKey, pushToken.value ?? null, today),
      )
    }

    await env.DB.batch(statements)

    return Response.json(
      { personId, phoneId, news: (newsEmail ?? existingPerson?.email ?? null) !== null },
      { status: 200, headers: noStore() },
    )
  }

  const handleReadPhones = async (request: Request, env: Env, url: URL): Promise<Response> => {
    const auth = await readAuth(request, env, url.pathname, 0)

    if (auth instanceof Response) return auth

    const phonesRes = await env.DB.prepare(
      "SELECT id, link_key, seal_key, push_token IS NOT NULL AS can_ring, seen_on FROM phone WHERE person_id = ? ORDER BY id",
    )
      .bind(auth.caller.person_id)
      .all<PhoneListRow>()

    const lettersRes = await env.DB.prepare("DELETE FROM letter WHERE phone_id = ? RETURNING id, sealed")
      .bind(auth.caller.id)
      .all<LetterRow>()

    const phones = phonesRes.results.map((row) => ({
      id: row.id,
      linkKey: row.link_key,
      sealKey: row.seal_key,
      canRing: row.can_ring === 1,
      seenOn: row.seen_on,
    }))

    const letters = [...lettersRes.results]
      .sort((a, b) => a.id - b.id)
      .map((row) => ({ id: row.id, sealed: encodeBase64(blobToBytes(row.sealed)) }))

    return Response.json({ phones, letters }, { status: 200, headers: noStore() })
  }

  const handleSendLetter = async (request: Request, env: Env, url: URL, match: RegExpExecArray): Promise<Response> => {
    const auth = await readAuth(request, env, url.pathname)

    if (auth instanceof Response) return auth
    const recipientId = match[1]
    const fields = parseObject(auth.body, LETTER_KEYS)

    if (recipientId === undefined || recipientId === auth.caller.id || fields === null) return err(400, "bad_request")
    const sealed = fields.get("sealed")
    const ring = fields.get("ring")

    if (
      !isString(sealed) ||
      !LETTER_SEALED_PATTERN.test(sealed) ||
      (ring !== undefined && (!isString(ring) || !RING_SEALED_PATTERN.test(ring)))
    )
      return err(400, "bad_request")

    const recipient = await findPhone(env, recipientId)

    if (recipient === null || recipient.person_id !== auth.caller.person_id) return err(404, "not_found")

    const inserted = await env.DB.prepare("INSERT INTO letter (phone_id, sealed) VALUES (?, ?) RETURNING id")
      .bind(recipient.id, decodeBase64(sealed))
      .first<{ readonly id: number }>()

    if (ring !== undefined && recipient.push_token !== null) {
      try {
        const res = await fetcher(PUSH_RELAY_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: recipient.push_token, sealed: ring }),
        })

        await res.body?.cancel()

        if (res.status === 410)
          await env.DB.prepare("UPDATE phone SET push_token = NULL WHERE id = ?").bind(recipient.id).run()
      } catch {}
    }

    return Response.json({ id: inserted?.id ?? 0 }, { status: 201, headers: noStore() })
  }

  const handleRenewPhone = async (request: Request, env: Env, url: URL): Promise<Response> => {
    const auth = await readAuth(request, env, url.pathname)

    if (auth instanceof Response) return auth
    const fields = parseObject(auth.body, RENEW_KEYS)

    if (fields === null) return err(400, "bad_request")
    const pushToken = parsePushToken(fields)
    const news = fields.get("news")

    if (!pushToken.ok || (news !== undefined && news !== false)) return err(400, "bad_request")
    const today = isoDateUtc(now())
    const nextToken = pushToken.value === undefined ? auth.caller.push_token : pushToken.value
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

    if (news === false)
      statements.push(
        env.DB.prepare("UPDATE person SET email = NULL, news_on = NULL WHERE id = ?").bind(auth.caller.person_id),
      )

    if (statements.length > 0) await env.DB.batch(statements)

    return Response.json({ seenOn: nextSeen, canRing: nextToken !== null }, { status: 200, headers: noStore() })
  }

  const handleRemovePhone = async (request: Request, env: Env, url: URL, match: RegExpExecArray): Promise<Response> => {
    const auth = await readAuth(request, env, url.pathname, 0)

    if (auth instanceof Response) return auth
    const targetId = match[1]

    if (targetId === undefined) return err(404, "not_found")

    const result = await env.DB.prepare("DELETE FROM phone WHERE id = ? AND person_id = ?")
      .bind(targetId, auth.caller.person_id)
      .run()

    return (result.meta.changes ?? 0) === 0 ? err(404, "not_found") : emptyReply(204)
  }

  const handleDeleteAccount = async (request: Request, env: Env, url: URL): Promise<Response> => {
    const auth = await readAuth(request, env, url.pathname)

    if (auth instanceof Response) return auth
    const fields = parseObject(auth.body, DELETE_KEYS)
    const code = fields?.get("authorizationCode")

    if (!isString(code) || code === "" || code.length > 2048) return err(400, "bad_request")

    const person = await env.DB.prepare("SELECT apple_id FROM person WHERE id = ?")
      .bind(auth.caller.person_id)
      .first<{ readonly apple_id: string }>()

    if (person === null) return err(404, "not_found")
    const revoked = await apple.revokeByCode(env, code, person.apple_id)

    if (revoked === "invalid_code") return err(400, "invalid_apple_code")

    if (revoked === "upstream_error") return err(503, "retry")
    await env.DB.prepare("DELETE FROM person WHERE id = ?").bind(auth.caller.person_id).run()

    return emptyReply(204)
  }

  const handleAppleNotifications = async (request: Request, env: Env): Promise<Response> => {
    const body = await readBody(request)

    if (body === null) return err(413, "payload_too_large")
    const jwt = parseObject(body, NOTICE_KEYS)?.get("payload")

    if (!isString(jwt) || jwt === "") return err(400, "bad_request")
    const verified = await apple.verifyJwt(jwt, false)

    if (verified === null || verified.events === null) return err(401, "invalid_token")
    const { type, sub } = verified.events

    if (type === "consent-revoked" || type === "account-deleted")
      await env.DB.prepare("DELETE FROM person WHERE apple_id = ?").bind(sub).run()
    else if (type === "email-disabled")
      await env.DB.prepare("UPDATE person SET email = NULL, news_on = NULL WHERE apple_id = ?").bind(sub).run()

    return emptyReply(200)
  }

  const handleUnsubscribe = async (request: Request, env: Env, url: URL): Promise<Response> => {
    let token = url.searchParams.get("token")

    if (token === null && request.method === "POST") {
      const body = await readBody(request)

      if (body === null) return err(413, "payload_too_large")
      token = new URLSearchParams(decoder.decode(body)).get("token")
    }

    const personId = token === null ? null : await verifyUnsubscribeToken(env.NEWS_SECRET, token)

    if (personId === null) return textReply(400, "Invalid link.")
    await env.DB.prepare("UPDATE person SET email = NULL, news_on = NULL WHERE id = ?").bind(personId).run()

    return textReply(200, "News switched off.")
  }

  const routes: ReadonlyArray<Route> = [
    { method: "POST", pattern: /^\/signin$/, handle: handleSignIn },
    { method: "GET", pattern: /^\/phones$/, handle: handleReadPhones },
    { method: "POST", pattern: /^\/phones\/([0-9a-f]{64})\/letters$/, handle: handleSendLetter },
    { method: "PATCH", pattern: /^\/phone$/, handle: handleRenewPhone },
    { method: "DELETE", pattern: /^\/phones\/([0-9a-f]{64})$/, handle: handleRemovePhone },
    { method: "DELETE", pattern: /^\/account$/, handle: handleDeleteAccount },
    { method: "POST", pattern: /^\/apple\/notifications$/, handle: handleAppleNotifications },
    { method: "GET", pattern: /^\/unsubscribe$/, handle: handleUnsubscribe },
    { method: "POST", pattern: /^\/unsubscribe$/, handle: handleUnsubscribe },
  ]

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url)
      const allowed: string[] = []

      for (const route of routes) {
        const match = route.pattern.exec(url.pathname)

        if (match === null) continue

        if (route.method === request.method) return route.handle(request, env, url, match)
        allowed.push(route.method)
      }

      return allowed.length > 0 ? emptyReply(405, { allow: allowed.join(", ") }) : err(404, "not_found")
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
