import { describe, expect, it } from "vitest"

import { type ApnsFetchInit, createRelay, type Env } from "../src/index.ts"

const VALID_TOKEN = "a3f90123456789abcdef0123456789abcdef0123456789abcdef0123456789ab"
const VALID_SEALED = `${"A".repeat(2795)}=`
const KEY_ID = "ABC123DEFG"
const TEAM_ID = "TEAM123456"
const WINDOW_SECONDS = 45 * 60
const DAY_SECONDS = 86_400

interface CapturedCall {
  readonly url: string
  readonly init: ApnsFetchInit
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

const makeRequest = (
  body: string | ReadableStream<Uint8Array>,
  options: {
    readonly path?: string
    readonly method?: string
    readonly ip?: string
    readonly headers?: Record<string, string>
  } = {},
): Request => {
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

const tokenForIndex = (index: number): string => index.toString(16).padStart(64, "0")

describe("push relay", () => {
  it("delivers a valid sealed notification to Apple with fixed alert, topic, 24h expiry, and valid ES256 signature", async () => {
    const { pem, publicKey } = await generateTestApnsKey()
    const nowSeconds = 1_767_000_123
    const now = () => nowSeconds * 1000
    const calls: CapturedCall[] = []

    const relay = createRelay({
      now,
      fetch: async (url, init) => {
        calls.push({ url, init })

        return new Response(null, { status: 200 })
      },
    })

    const response = await relay.fetch(
      makeRequest(JSON.stringify({ token: VALID_TOKEN.toUpperCase(), sealed: VALID_SEALED })),
      makeEnv(pem, now),
    )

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

    const apnsBody = JSON.parse(call.init.body)

    expect(apnsBody).toEqual({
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

  it("answers 410 gone for Apple 410 Unregistered and Apple 400 BadDeviceToken", async () => {
    const { pem } = await generateTestApnsKey()
    const now = () => 1_767_000_000_000
    const env = makeEnv(pem, now)

    const relay410 = createRelay({
      now,
      fetch: async () =>
        new Response(JSON.stringify({ reason: "Unregistered", timestamp: 1_767_000_000_000 }), { status: 410 }),
    })

    const unregistered = await relay410.fetch(
      makeRequest(JSON.stringify({ token: VALID_TOKEN, sealed: VALID_SEALED })),
      env,
    )

    expect(unregistered.status).toBe(410)
    expect(await unregistered.json()).toEqual({ error: "gone" })

    const relayBadToken = createRelay({
      now,
      fetch: async () => new Response(JSON.stringify({ reason: "BadDeviceToken" }), { status: 400 }),
    })

    const badToken = await relayBadToken.fetch(
      makeRequest(JSON.stringify({ token: VALID_TOKEN, sealed: VALID_SEALED })),
      env,
    )

    expect(badToken.status).toBe(410)
    expect(await badToken.json()).toEqual({ error: "gone" })
  })

  it("answers 503 retry for transient Apple failures and network errors", async () => {
    const { pem } = await generateTestApnsKey()
    const now = () => 1_767_000_000_000
    const env = makeEnv(pem, now)

    const responses: ReadonlyArray<() => Promise<Response>> = [
      async () => new Response(JSON.stringify({ reason: "ServiceUnavailable" }), { status: 503 }),
      async () => new Response(JSON.stringify({ reason: "InternalServerError" }), { status: 500 }),
      async () => new Response(JSON.stringify({ reason: "TooManyRequests" }), { status: 429 }),
      async () => new Response(JSON.stringify({ reason: "BadTopic" }), { status: 400 }),
      async () => {
        throw new Error("connection reset")
      },
    ]

    for (const responder of responses) {
      const relay = createRelay({ now, fetch: responder })

      const reply = await relay.fetch(makeRequest(JSON.stringify({ token: VALID_TOKEN, sealed: VALID_SEALED })), env)

      expect(reply.status).toBe(503)
      expect(await reply.json()).toEqual({ error: "retry" })
    }
  })

  it("rejects unknown, malformed, or wrong-size bodies and unknown routes without calling Apple", async () => {
    const { pem } = await generateTestApnsKey()
    const now = () => 1_767_000_000_000
    const calls: CapturedCall[] = []

    const relay = createRelay({
      now,
      fetch: async (url, init) => {
        calls.push({ url, init })

        return new Response(null, { status: 200 })
      },
    })

    const env = makeEnv(pem, now)

    const badBodies = [
      "not json",
      "null",
      "[]",
      JSON.stringify({ hello: "world" }),
      JSON.stringify({ token: VALID_TOKEN }),
      JSON.stringify({ sealed: VALID_SEALED }),
      JSON.stringify({ token: VALID_TOKEN, sealed: VALID_SEALED, alert: "custom text" }),
      JSON.stringify({ token: "not-hex-token", sealed: VALID_SEALED }),
      JSON.stringify({ token: "deadbeef", sealed: VALID_SEALED }),
      JSON.stringify({ token: VALID_TOKEN, sealed: "A".repeat(2795) }),
      JSON.stringify({ token: VALID_TOKEN, sealed: "A".repeat(2797) }),
      JSON.stringify({ token: VALID_TOKEN, sealed: `${"!".repeat(2795)}=` }),
    ]

    for (const body of badBodies) {
      const reply = await relay.fetch(makeRequest(body), env)

      expect(reply.status).toBe(400)
      expect(await reply.json()).toEqual({ error: "bad_request" })
    }

    const wrongPath = await relay.fetch(
      makeRequest(JSON.stringify({ token: VALID_TOKEN, sealed: VALID_SEALED }), { path: "/other" }),
      env,
    )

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
    const { pem } = await generateTestApnsKey()
    const now = () => 1_767_000_000_000
    const calls: CapturedCall[] = []

    const relay = createRelay({
      now,
      fetch: async (url, init) => {
        calls.push({ url, init })

        return new Response(null, { status: 200 })
      },
    })

    const env = makeEnv(pem, now)
    const oversized = JSON.stringify({ token: VALID_TOKEN, sealed: "A".repeat(4500) })

    const withHeader = await relay.fetch(
      makeRequest(oversized, { headers: { "content-length": String(oversized.length) } }),
      env,
    )

    expect(withHeader.status).toBe(413)
    expect(await withHeader.json()).toEqual({ error: "payload_too_large" })

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new TextEncoder().encode("x".repeat(1024))

        for (let i = 0; i < 5; i += 1) controller.enqueue(chunk)
        controller.close()
      },
    })

    const streamed = await relay.fetch(makeRequest(stream), env)

    expect(streamed.status).toBe(413)
    expect(await streamed.json()).toEqual({ error: "payload_too_large" })
    expect(calls).toHaveLength(0)
  })

  it("enforces 10 requests per minute per phone and 60 per minute per sender IP", async () => {
    const { pem } = await generateTestApnsKey()
    const now = () => 1_767_000_000_000
    const calls: CapturedCall[] = []

    const relay = createRelay({
      now,
      fetch: async (url, init) => {
        calls.push({ url, init })

        return new Response(null, { status: 200 })
      },
    })

    const phoneEnv = makeEnv(pem, now)

    for (let i = 0; i < 10; i += 1) {
      const token = i % 2 === 0 ? VALID_TOKEN : VALID_TOKEN.toUpperCase()

      const reply = await relay.fetch(
        makeRequest(JSON.stringify({ token, sealed: VALID_SEALED }), { ip: `203.0.113.${i + 1}` }),
        phoneEnv,
      )

      expect(reply.status).toBe(204)
    }

    const eleventhForSamePhone = await relay.fetch(
      makeRequest(JSON.stringify({ token: VALID_TOKEN, sealed: VALID_SEALED }), { ip: "203.0.113.99" }),
      phoneEnv,
    )

    expect(eleventhForSamePhone.status).toBe(429)
    expect(eleventhForSamePhone.headers.get("retry-after")).toBe("60")
    expect(calls).toHaveLength(10)

    const otherPhone = await relay.fetch(
      makeRequest(JSON.stringify({ token: tokenForIndex(999), sealed: VALID_SEALED }), { ip: "203.0.113.99" }),
      phoneEnv,
    )

    expect(otherPhone.status).toBe(204)
    expect(calls).toHaveLength(11)

    const senderEnv = makeEnv(pem, now)
    const senderCallsBefore = calls.length

    for (let i = 0; i < 60; i += 1) {
      const reply = await relay.fetch(
        makeRequest(JSON.stringify({ token: tokenForIndex(i + 1), sealed: VALID_SEALED }), { ip: "198.51.100.7" }),
        senderEnv,
      )

      expect(reply.status).toBe(204)
    }

    const sixtyFirstForSameSender = await relay.fetch(
      makeRequest(JSON.stringify({ token: tokenForIndex(61), sealed: VALID_SEALED }), { ip: "198.51.100.7" }),
      senderEnv,
    )

    expect(sixtyFirstForSameSender.status).toBe(429)
    expect(calls).toHaveLength(senderCallsBefore + 60)

    const otherSender = await relay.fetch(
      makeRequest(JSON.stringify({ token: tokenForIndex(61), sealed: VALID_SEALED }), { ip: "198.51.100.8" }),
      senderEnv,
    )

    expect(otherSender.status).toBe(204)
    expect(calls).toHaveLength(senderCallsBefore + 61)
  })

  it("signs the exact same APNs token from two separate relay instances within 45 minutes and rotates on the next window", async () => {
    const { pem, publicKey } = await generateTestApnsKey()
    const bucket = Math.floor(1_767_000_000 / WINDOW_SECONDS) * WINDOW_SECONDS
    const placeATime = () => (bucket + 12) * 1000
    const placeBTime = () => (bucket + WINDOW_SECONDS - 10) * 1000
    const nextWindowTime = () => (bucket + WINDOW_SECONDS) * 1000
    const authHeaders: Array<string | undefined> = []

    const captureFetch = async (_url: string, init: ApnsFetchInit) => {
      authHeaders.push(init.headers.authorization)

      return new Response(null, { status: 200 })
    }

    const placeA = createRelay({ now: placeATime, fetch: captureFetch })
    const placeB = createRelay({ now: placeBTime, fetch: captureFetch })
    const placeC = createRelay({ now: nextWindowTime, fetch: captureFetch })

    const body = JSON.stringify({ token: VALID_TOKEN, sealed: VALID_SEALED })
    const replyA = await placeA.fetch(makeRequest(body), makeEnv(pem, placeATime))
    const replyB = await placeB.fetch(makeRequest(body), makeEnv(pem, placeBTime))
    const replyC = await placeC.fetch(makeRequest(body), makeEnv(pem, nextWindowTime))

    expect(replyA.status).toBe(204)
    expect(replyB.status).toBe(204)
    expect(replyC.status).toBe(204)
    expect(authHeaders).toHaveLength(3)
    expect(authHeaders[0]).toBe(authHeaders[1])
    expect(authHeaders[2]).not.toBe(authHeaders[0])

    const first = await verifyApnsJwt(authHeaders[0], publicKey)
    const rotated = await verifyApnsJwt(authHeaders[2], publicKey)

    expect(first.payload.iat).toBe(bucket)
    expect(rotated.payload.iat).toBe(bucket + WINDOW_SECONDS)
  })
})
