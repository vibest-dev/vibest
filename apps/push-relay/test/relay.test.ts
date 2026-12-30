import { describe, expect, it } from "vitest"

import { type ApnsFetchInit, createRelay, type Env } from "../src/index.ts"

const VALID_TOKEN = "a3f90123456789abcdef0123456789abcdef0123456789abcdef0123456789ab"
const VALID_SEALED = `${"A".repeat(2795)}=`
const KEY_ID = "ABC123DEFG"
const TEAM_ID = "TEAM123456"
const WINDOW_SECONDS = 45 * 60
const DAY_SECONDS = 86_400
const DEFAULT_NOW_SECONDS = 1_767_000_123

interface CapturedCall {
  readonly url: string
  readonly init: ApnsFetchInit
}

interface RequestOptions {
  readonly path?: string
  readonly method?: string
  readonly ip?: string
  readonly headers?: Record<string, string>
}

interface FixtureOptions {
  readonly key?: { readonly pem: string; readonly publicKey: CryptoKey }
  readonly nowSeconds?: number
  readonly respond?: (url: string, init: ApnsFetchInit) => Promise<Response>
}

const makeRateLimit = (maxPerWindow: number, now: () => number): RateLimit => {
  const counts = new Map<string, number>()

  return {
    async limit({ key, delta = 1 }) {
      const bucket = Math.floor(now() / 60_000)
      const slot = `${bucket}:${key}`
      const current = counts.get(slot) ?? 0

      if (current >= maxPerWindow) return { success: false }
      counts.set(slot, current + delta)

      return { success: true }
    },
  }
}

const toPem = (pkcs8: ArrayBuffer): string => {
  const bytes = new Uint8Array(pkcs8)
  let binary = ""

  for (const byte of bytes) binary += String.fromCharCode(byte)
  const base64 = btoa(binary)
  const lines: string[] = []

  for (let i = 0; i < base64.length; i += 64) lines.push(base64.slice(i, i + 64))

  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----`
}

const base64UrlDecode = (encoded: string): Uint8Array => {
  const normalized = encoded.replaceAll("-", "+").replaceAll("_", "/")
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)

  return bytes
}

const generateTestApnsKey = async (): Promise<{ readonly pem: string; readonly publicKey: CryptoKey }> => {
  const generated = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])

  if (generated instanceof CryptoKey) throw new Error("Expected P-256 key pair")
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", generated.privateKey)

  if (!(pkcs8 instanceof ArrayBuffer)) throw new Error("Expected PKCS#8 ArrayBuffer")

  return { pem: toPem(pkcs8), publicKey: generated.publicKey }
}

const verifyApnsJwt = async (
  authorization: string | undefined,
  publicKey: CryptoKey,
): Promise<{
  readonly jwt: string
  readonly header: { readonly alg: string; readonly kid: string }
  readonly payload: { readonly iss: string; readonly iat: number }
}> => {
  if (authorization === undefined || !authorization.startsWith("bearer "))
    throw new Error(`Expected bearer authorization header, got ${String(authorization)}`)
  const jwt = authorization.slice("bearer ".length)
  const parts = jwt.split(".")

  if (parts.length !== 3) throw new Error("Expected three JWT segments")
  const [headerPart, payloadPart, signaturePart] = parts

  if (headerPart === undefined || payloadPart === undefined || signaturePart === undefined)
    throw new Error("Missing JWT segment")
  const signingInput = new TextEncoder().encode(`${headerPart}.${payloadPart}`)
  const signature = base64UrlDecode(signaturePart)

  const verified = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, signature, signingInput)
  expect(verified).toBe(true)

  const decoder = new TextDecoder()

  return {
    jwt,
    header: JSON.parse(decoder.decode(base64UrlDecode(headerPart))),
    payload: JSON.parse(decoder.decode(base64UrlDecode(payloadPart))),
  }
}

const makeRequest = (body: string | ReadableStream<Uint8Array>, options: RequestOptions = {}): Request => {
  const headers = {
    "content-type": "application/json",
    "CF-Connecting-IP": options.ip ?? "203.0.113.10",
    ...options.headers,
  }

  return new Request(`https://push.vibest.dev${options.path ?? "/apns"}`, {
    method: options.method ?? "POST",
    headers,
    body,
  })
}

const makeEnv = (pem: string, now: () => number): Env => ({
  APNS_KEY: pem,
  APNS_KEY_ID: KEY_ID,
  APNS_TEAM_ID: TEAM_ID,
  PHONE_LIMIT: makeRateLimit(10, now),
  CLIENT_LIMIT: makeRateLimit(60, now),
})

const validBody = (token = VALID_TOKEN, sealed = VALID_SEALED): string => JSON.stringify({ token, sealed })

const tokenForIndex = (index: number): string => index.toString(16).padStart(64, "0")

const makeFixture = async (options: FixtureOptions = {}) => {
  const { pem, publicKey } = options.key ?? (await generateTestApnsKey())
  const nowSeconds = options.nowSeconds ?? DEFAULT_NOW_SECONDS
  const now = () => nowSeconds * 1000
  const calls: CapturedCall[] = []

  const fetch = async (url: string, init: ApnsFetchInit) => {
    calls.push({ url, init })

    return options.respond === undefined ? new Response(null, { status: 200 }) : options.respond(url, init)
  }

  const env = makeEnv(pem, now)
  const relay = createRelay({ now, fetch })

  const send = (body: string | ReadableStream<Uint8Array> = validBody(), requestOptions?: RequestOptions) =>
    relay.fetch(makeRequest(body, requestOptions), env)

  return { pem, publicKey, nowSeconds, now, env, calls, relay, send }
}

describe("push relay", () => {
  it("delivers a valid sealed notification to Apple with fixed alert, topic, 24h expiry, and valid ES256 signature", async () => {
    const { publicKey, nowSeconds, calls, send } = await makeFixture()
    const response = await send(validBody(VALID_TOKEN.toUpperCase()))

    expect(response.status).toBe(204)
    expect(calls).toHaveLength(1)
    const call = calls[0]

    if (call === undefined) throw new Error("Expected one Apple call")
    expect(call.url).toBe(`https://api.push.apple.com/3/device/${VALID_TOKEN}`)
    expect(call.init.method).toBe("POST")
    expect(call.init.headers["apns-topic"]).toBe("dev.vibest.mobile")
    expect(call.init.headers["apns-push-type"]).toBe("alert")
    expect(call.init.headers["apns-expiration"]).toBe(String(nowSeconds + DAY_SECONDS))
    expect(call.init.headers["apns-priority"]).toBe("10")

    expect(JSON.parse(call.init.body)).toEqual({
      aps: {
        alert: { title: "Vibest", body: "An agent needs you" },
        sound: "default",
        "mutable-content": 1,
      },
      sealed: VALID_SEALED,
    })
    expect(new TextEncoder().encode(call.init.body).byteLength).toBeLessThan(4096)

    const verified = await verifyApnsJwt(call.init.headers.authorization, publicKey)

    expect(verified.header).toEqual({ alg: "ES256", kid: KEY_ID })
    expect(verified.payload).toEqual({
      iss: TEAM_ID,
      iat: Math.floor(nowSeconds / WINDOW_SECONDS) * WINDOW_SECONDS,
    })
  })

  it.each<{
    readonly name: string
    readonly respond: () => Promise<Response>
    readonly status: number
    readonly error: string
  }>([
    {
      name: "Apple 410 Unregistered",
      respond: async () =>
        new Response(JSON.stringify({ reason: "Unregistered", timestamp: 1_767_000_000_000 }), { status: 410 }),
      status: 410,
      error: "gone",
    },
    {
      name: "Apple 400 BadDeviceToken",
      respond: async () => new Response(JSON.stringify({ reason: "BadDeviceToken" }), { status: 400 }),
      status: 410,
      error: "gone",
    },
    {
      name: "Apple 503 ServiceUnavailable",
      respond: async () => new Response(JSON.stringify({ reason: "ServiceUnavailable" }), { status: 503 }),
      status: 503,
      error: "retry",
    },
    {
      name: "Apple 500 InternalServerError",
      respond: async () => new Response(JSON.stringify({ reason: "InternalServerError" }), { status: 500 }),
      status: 503,
      error: "retry",
    },
    {
      name: "Apple 429 TooManyRequests",
      respond: async () => new Response(JSON.stringify({ reason: "TooManyRequests" }), { status: 429 }),
      status: 503,
      error: "retry",
    },
    {
      name: "Apple 400 non-BadDeviceToken",
      respond: async () => new Response(JSON.stringify({ reason: "BadTopic" }), { status: 400 }),
      status: 503,
      error: "retry",
    },
    {
      name: "Apple network error",
      respond: async () => {
        throw new Error("connection reset")
      },
      status: 503,
      error: "retry",
    },
  ])("maps $name to $status $error", async ({ respond, status, error }) => {
    const { send } = await makeFixture({ respond })
    const reply = await send()

    expect(reply.status).toBe(status)
    expect(await reply.json()).toEqual({ error })
  })

  it("rejects unknown, malformed, or wrong-size bodies and unknown routes without calling Apple", async () => {
    const { calls, env, relay, send } = await makeFixture()

    const badBodies = [
      "not json",
      "null",
      "[]",
      JSON.stringify({ hello: "world" }),
      JSON.stringify({ token: VALID_TOKEN }),
      JSON.stringify({ sealed: VALID_SEALED }),
      JSON.stringify({ token: VALID_TOKEN, sealed: VALID_SEALED, alert: "custom text" }),
      validBody("not-hex-token"),
      validBody("deadbeef"),
      validBody(VALID_TOKEN, "A".repeat(2795)),
      validBody(VALID_TOKEN, "A".repeat(2796)),
      validBody(VALID_TOKEN, "A".repeat(2797)),
      validBody(VALID_TOKEN, `${"A".repeat(2794)}==`),
      validBody(VALID_TOKEN, `${"-".repeat(2795)}=`),
      validBody(VALID_TOKEN, `${"!".repeat(2795)}=`),
    ]

    for (const body of badBodies) {
      const reply = await send(body)

      expect(reply.status).toBe(400)
      expect(await reply.json()).toEqual({ error: "bad_request" })
    }

    const wrongPath = await send(validBody(), { path: "/other" })

    expect(wrongPath.status).toBe(404)

    const wrongMethod = await relay.fetch(
      new Request("https://push.vibest.dev/apns", { method: "GET", headers: { "CF-Connecting-IP": "203.0.113.10" } }),
      env,
    )

    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.headers.get("allow")).toBe("POST")
    expect(calls).toHaveLength(0)
  })

  it("rejects bodies larger than 4,096 bytes both with content-length and when streamed", async () => {
    const { calls, send } = await makeFixture()
    const oversized = validBody(VALID_TOKEN, "A".repeat(4500))
    const withHeader = await send(oversized, { headers: { "content-length": String(oversized.length) } })

    expect(withHeader.status).toBe(413)
    expect(await withHeader.json()).toEqual({ error: "payload_too_large" })

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new TextEncoder().encode("x".repeat(1024))

        for (let i = 0; i < 5; i += 1) controller.enqueue(chunk)
        controller.close()
      },
    })

    const streamed = await send(stream)

    expect(streamed.status).toBe(413)
    expect(await streamed.json()).toEqual({ error: "payload_too_large" })
    expect(calls).toHaveLength(0)
  })

  it("enforces 10 requests per minute per phone and 60 per minute per sender IP", async () => {
    const phone = await makeFixture()

    for (let i = 0; i < 10; i += 1) {
      const token = i % 2 === 0 ? VALID_TOKEN : VALID_TOKEN.toUpperCase()
      const reply = await phone.send(validBody(token), { ip: `203.0.113.${i + 1}` })

      expect(reply.status).toBe(204)
    }

    const eleventhForSamePhone = await phone.send(validBody(), { ip: "203.0.113.99" })

    expect(eleventhForSamePhone.status).toBe(429)
    expect(eleventhForSamePhone.headers.get("retry-after")).toBe("60")
    expect(phone.calls).toHaveLength(10)

    const otherPhone = await phone.send(validBody(tokenForIndex(999)), { ip: "203.0.113.99" })

    expect(otherPhone.status).toBe(204)
    expect(phone.calls).toHaveLength(11)

    const sender = await makeFixture()

    for (let i = 0; i < 60; i += 1) {
      const reply = await sender.send(validBody(tokenForIndex(i + 1)), { ip: "198.51.100.7" })

      expect(reply.status).toBe(204)
    }

    const sixtyFirstForSameSender = await sender.send(validBody(tokenForIndex(61)), { ip: "198.51.100.7" })

    expect(sixtyFirstForSameSender.status).toBe(429)
    expect(sender.calls).toHaveLength(60)

    const otherSender = await sender.send(validBody(tokenForIndex(61)), { ip: "198.51.100.8" })

    expect(otherSender.status).toBe(204)
    expect(sender.calls).toHaveLength(61)
  })

  it("signs the exact same APNs token from two separate relay instances within 45 minutes and rotates on the next window", async () => {
    const key = await generateTestApnsKey()
    const bucket = Math.floor(DEFAULT_NOW_SECONDS / WINDOW_SECONDS) * WINDOW_SECONDS
    const placeA = await makeFixture({ key, nowSeconds: bucket + 12 })
    const placeB = await makeFixture({ key, nowSeconds: bucket + WINDOW_SECONDS - 10 })
    const nextWindow = await makeFixture({ key, nowSeconds: bucket + WINDOW_SECONDS })

    expect((await placeA.send()).status).toBe(204)
    expect((await placeB.send()).status).toBe(204)
    expect((await nextWindow.send()).status).toBe(204)

    const tokenA = placeA.calls[0]?.init.headers.authorization
    const tokenB = placeB.calls[0]?.init.headers.authorization
    const tokenNext = nextWindow.calls[0]?.init.headers.authorization

    expect(tokenA).toBe(tokenB)
    expect(tokenNext).not.toBe(tokenA)

    const first = await verifyApnsJwt(tokenA, key.publicKey)
    const rotated = await verifyApnsJwt(tokenNext, key.publicKey)

    expect(first.payload.iat).toBe(bucket)
    expect(rotated.payload.iat).toBe(bucket + WINDOW_SECONDS)
  })
})
