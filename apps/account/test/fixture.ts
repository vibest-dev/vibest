import fs from "node:fs"
import path from "node:path"

import { Miniflare } from "miniflare"
import { expect } from "vitest"

import { APPLE_AUDIENCE, APPLE_ISSUER, APPLE_JWKS_URL, APPLE_REVOKE_URL, APPLE_TOKEN_URL } from "../src/apple.ts"
import {
  decodeBase64,
  decoder,
  encodeBase64,
  encodeBase64Url,
  encodeHex,
  encoder,
  PUSH_INFO,
  PUSH_PLAINTEXT_BYTES,
  sha256Hex,
} from "../src/crypto.ts"
import { createAccount, type Env, PUSH_RELAY_URL } from "../src/index.ts"

export const DAY_MS = 86_400_000
export const DEFAULT_NOW_MS = Date.parse("2027-02-03T12:00:00Z")
export const APPLE_KEY_ID = "SIGNKEY123"
export const APPLE_TEAM_ID = "TEAM123456"
export const NEWS_SECRET = "test-news-hmac-secret-0123456789abcdef"
export const PUSH_TOKEN_A = "a3f90123456789abcdef0123456789abcdef0123456789abcdef0123456789ab"
export const PUSH_TOKEN_B = "b4e80123456789abcdef0123456789abcdef0123456789abcdef0123456789cd"

const RELAY_SEALED_PATTERN = /^[A-Za-z0-9+/]{2795}=$/
const EMPTY = new Uint8Array(0)
const ZERO_SALT = new Uint8Array(32)
const MIGRATION_SQL = fs.readFileSync(path.join(import.meta.dirname, "../migrations/0001_initial.sql"), "utf8")

export const PUSH_FIXTURE = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "../../../packages/core/fixtures/push-sealed.json"), "utf8"),
) as {
  readonly recipient: { readonly privateKey: string; readonly publicKey: string }
  readonly payload: Record<string, string>
  readonly sealed: string
}

export interface TestPhone {
  readonly id: string
  readonly linkKey: string
  readonly sealKey: string
  readonly signingPrivateKey: CryptoKey
  readonly sealPrivateKey: CryptoKey
}

export interface RelayCall {
  readonly token: string
  readonly sealed: string
}

export interface RevokeCall {
  readonly token: string
  readonly tokenTypeHint: string | null
}

export interface SignTokenOptions {
  readonly sub?: string
  readonly nonce?: string
  readonly email?: string
  readonly emailVerified?: boolean | string
  readonly exp?: number
  readonly iss?: string
  readonly aud?: string
  readonly kid?: string
  readonly privateKey?: CryptoKey
}

export interface NoticeOptions {
  readonly type: string
  readonly sub: string
  readonly iss?: string
  readonly aud?: string
  readonly kid?: string
  readonly privateKey?: CryptoKey
  readonly asObject?: boolean
}

export interface TestKeys {
  readonly rsaPrimary: Awaited<ReturnType<typeof generateRsaKeyPair>>
  readonly rsaRotated: Awaited<ReturnType<typeof generateRsaKeyPair>>
  readonly rsaRogue: Awaited<ReturnType<typeof generateRsaKeyPair>>
  readonly clientSecretKey: Awaited<ReturnType<typeof generateClientSecretKey>>
}

const concat = (...parts: ReadonlyArray<Uint8Array>): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let offset = 0

  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }

  return out
}

const u16be = (value: number): Uint8Array<ArrayBuffer> => Uint8Array.of((value >> 8) & 0xff, value & 0xff)

const HPKE_V1 = encoder.encode("HPKE-v1")
const KEM_SUITE_ID = concat(encoder.encode("KEM"), u16be(0x0020))
const HPKE_SUITE_ID = concat(encoder.encode("HPKE"), u16be(0x0020), u16be(0x0001), u16be(0x0002))
const PUSH_INFO_BYTES = encoder.encode(PUSH_INFO)

const hmacSha256 = async (keyBytes: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) => {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])

  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data))
}

const labeledExtract = (
  suiteId: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  label: string,
  ikm: Uint8Array<ArrayBuffer>,
) => hmacSha256(salt.byteLength === 0 ? ZERO_SALT : salt, concat(HPKE_V1, suiteId, encoder.encode(label), ikm))

const labeledExpand = async (
  suiteId: Uint8Array<ArrayBuffer>,
  prk: Uint8Array<ArrayBuffer>,
  label: string,
  info: Uint8Array<ArrayBuffer>,
  length: number,
) => {
  const block = await hmacSha256(
    prk,
    concat(u16be(length), HPKE_V1, suiteId, encoder.encode(label), info, Uint8Array.of(1)),
  )

  return new Uint8Array(block.subarray(0, length))
}

export const importRawX25519PrivateKey = (raw32: Uint8Array): Promise<CryptoKey> => {
  const prefix = Uint8Array.of(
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

  return crypto.subtle.importKey("pkcs8", concat(prefix, raw32), { name: "X25519" }, false, ["deriveBits"])
}

export const openPushNotification = async (
  sealedBase64: string,
  recipientPrivateKey: CryptoKey,
  recipientPublicKeyBase64: string,
): Promise<Record<string, string>> => {
  const combined = decodeBase64(sealedBase64)
  const enc = new Uint8Array(combined.subarray(0, 32))
  const ciphertext = new Uint8Array(combined.subarray(32))
  const recipientPubBytes = decodeBase64(recipientPublicKeyBase64)
  const ephemeralPublicKey = await crypto.subtle.importKey("raw", enc, { name: "X25519" }, false, [])

  const dh = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "X25519", public: ephemeralPublicKey }, recipientPrivateKey, 256),
  )

  const eaePrk = await labeledExtract(KEM_SUITE_ID, EMPTY, "eae_prk", dh)
  const sharedSecret = await labeledExpand(KEM_SUITE_ID, eaePrk, "shared_secret", concat(enc, recipientPubBytes), 32)
  const pskIdHash = await labeledExtract(HPKE_SUITE_ID, EMPTY, "psk_id_hash", EMPTY)
  const infoHash = await labeledExtract(HPKE_SUITE_ID, EMPTY, "info_hash", PUSH_INFO_BYTES)
  const context = concat(Uint8Array.of(0x00), pskIdHash, infoHash)
  const secret = await labeledExtract(HPKE_SUITE_ID, sharedSecret, "secret", EMPTY)
  const key = await labeledExpand(HPKE_SUITE_ID, secret, "key", context, 32)
  const nonce = await labeledExpand(HPKE_SUITE_ID, secret, "base_nonce", context, 12)
  const aesKey = await crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["decrypt"])
  const plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aesKey, ciphertext))

  expect(plaintext.byteLength).toBe(PUSH_PLAINTEXT_BYTES)

  return JSON.parse(decoder.decode(plaintext)) as Record<string, string>
}

const toPem = (pkcs8: ArrayBuffer): string => {
  const base64 = encodeBase64(new Uint8Array(pkcs8))
  const lines: string[] = []

  for (let i = 0; i < base64.length; i += 64) lines.push(base64.slice(i, i + 64))

  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----`
}

export const generateTestPhone = async (): Promise<TestPhone> => {
  const signing = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])

  if (signing instanceof CryptoKey) throw new Error("Expected Ed25519 key pair")
  const rawLinkBuf = await crypto.subtle.exportKey("raw", signing.publicKey)

  if (!(rawLinkBuf instanceof ArrayBuffer)) throw new Error("Expected raw Ed25519 key")
  const rawLinkKey = new Uint8Array(rawLinkBuf)
  const linkKey = encodeHex(rawLinkKey)
  const id = await sha256Hex(rawLinkKey)
  const sealing = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])

  if (sealing instanceof CryptoKey) throw new Error("Expected X25519 key pair")
  const rawSealBuf = await crypto.subtle.exportKey("raw", sealing.publicKey)

  if (!(rawSealBuf instanceof ArrayBuffer)) throw new Error("Expected raw X25519 key")
  const sealKey = encodeBase64(new Uint8Array(rawSealBuf))

  return { id, linkKey, sealKey, signingPrivateKey: signing.privateKey, sealPrivateKey: sealing.privateKey }
}

const generateRsaKeyPair = async (kid: string) => {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )

  if (pair instanceof CryptoKey) throw new Error("Expected RSA key pair")
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey)

  if (jwk instanceof ArrayBuffer) throw new Error("Expected RSA JWK")

  return {
    kid,
    privateKey: pair.privateKey,
    publicJwk: { kty: "RSA", kid, use: "sig", alg: "RS256", n: jwk.n, e: jwk.e },
  }
}

const generateClientSecretKey = async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])

  if (pair instanceof CryptoKey) throw new Error("Expected P-256 key pair")
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey)

  if (!(pkcs8 instanceof ArrayBuffer)) throw new Error("Expected PKCS#8 key")

  return { pem: toPem(pkcs8), publicKey: pair.publicKey }
}

export const generateTestKeys = async (): Promise<TestKeys> => {
  const [rsaPrimary, rsaRotated, rsaRogue, clientSecretKey] = await Promise.all([
    generateRsaKeyPair("apple-key-1"),
    generateRsaKeyPair("apple-key-2"),
    generateRsaKeyPair("rogue-key"),
    generateClientSecretKey(),
  ])

  return { rsaPrimary, rsaRotated, rsaRogue, clientSecretKey }
}

export const createLocalD1 = async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response() } }",
    d1Databases: ["DB"],
  })

  const db = (await mf.getD1Database("DB")) as D1Database

  const statements = MIGRATION_SQL.split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "")

  for (const statement of statements) await db.prepare(statement).run()

  return { mf, db }
}

const signRsaJwt = async (
  header: { readonly alg: string; readonly kid: string },
  payloadJson: string,
  privateKey: CryptoKey,
): Promise<string> => {
  const head = encodeBase64Url(encoder.encode(JSON.stringify(header)))
  const body = encodeBase64Url(encoder.encode(payloadJson))
  const input = `${head}.${body}`
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, privateKey, encoder.encode(input)))

  return `${input}.${encodeBase64Url(sig)}`
}

const verifyClientSecretJwt = async (jwt: string | null, publicKey: CryptoKey, nowSeconds: number) => {
  if (jwt === null) throw new Error("Missing client_secret")
  const [head, body, sig] = jwt.split(".")

  if (head === undefined || body === undefined || sig === undefined) throw new Error("Malformed client_secret")

  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    decodeBase64(sig),
    encoder.encode(`${head}.${body}`),
  )

  expect(ok).toBe(true)
  const header = JSON.parse(decoder.decode(decodeBase64(head))) as { readonly alg: string; readonly kid: string }

  const claims = JSON.parse(decoder.decode(decodeBase64(body))) as {
    readonly iss: string
    readonly sub: string
    readonly aud: string
    readonly exp: number
  }

  expect(header).toEqual({ alg: "ES256", kid: APPLE_KEY_ID })
  expect(claims.iss).toBe(APPLE_TEAM_ID)
  expect(claims.sub).toBe(APPLE_AUDIENCE)
  expect(claims.aud).toBe(APPLE_ISSUER)
  expect(claims.exp).toBeGreaterThan(nowSeconds)
}

export const signPhoneAuth = async (
  phone: TestPhone,
  method: string,
  pathname: string,
  body: Uint8Array<ArrayBuffer>,
  timestampSeconds: number,
  phoneIdOverride?: string,
): Promise<string> => {
  const bodyHash = await sha256Hex(body)
  const message = encoder.encode(`vibest-account-v1\n${method}\n${pathname}\n${timestampSeconds}\n${bodyHash}`)
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, phone.signingPrivateKey, message))

  return `Ed25519 ${phoneIdOverride ?? phone.id}.${timestampSeconds}.${encodeBase64Url(sig)}`
}

export const makeLetter = (seed: number): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(4096)

  for (let i = 0; i < bytes.byteLength; i += 1) bytes[i] = (seed + i * 31) & 0xff

  return bytes
}

export const createHarness = (db: D1Database, keys: TestKeys) => {
  let currentNowMs = DEFAULT_NOW_MS
  const activeJwks = [keys.rsaPrimary.publicJwk]
  let jwksFetches = 0
  const validCodes = new Map<string, { readonly sub: string; readonly refreshToken: string }>()
  const revocations: RevokeCall[] = []
  const relayCalls: RelayCall[] = []
  let relayResponder: (call: RelayCall) => Promise<Response> = async () => new Response(null, { status: 204 })

  const now = () => currentNowMs
  const nowSeconds = () => Math.floor(currentNowMs / 1000)

  const signIdentityToken = (options: SignTokenOptions = {}) => {
    const payload = {
      iss: options.iss ?? APPLE_ISSUER,
      aud: options.aud ?? APPLE_AUDIENCE,
      sub: options.sub ?? "001764.apple-user-1",
      iat: nowSeconds() - 10,
      exp: options.exp ?? nowSeconds() + 600,
      nonce: options.nonce,
      email: options.email,
      email_verified: options.emailVerified,
    }

    return signRsaJwt(
      { alg: "RS256", kid: options.kid ?? keys.rsaPrimary.kid },
      JSON.stringify(payload),
      options.privateKey ?? keys.rsaPrimary.privateKey,
    )
  }

  const signNotice = (options: NoticeOptions) => {
    const event = { type: options.type, sub: options.sub, event_time: nowSeconds() }

    return signRsaJwt(
      { alg: "RS256", kid: options.kid ?? keys.rsaPrimary.kid },
      JSON.stringify({
        iss: options.iss ?? APPLE_ISSUER,
        aud: options.aud ?? APPLE_AUDIENCE,
        iat: nowSeconds(),
        jti: `notice-${nowSeconds()}`,
        events: options.asObject ? event : JSON.stringify(event),
      }),
      options.privateKey ?? keys.rsaPrimary.privateKey,
    )
  }

  const fakeFetch = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url === APPLE_JWKS_URL) {
      jwksFetches += 1

      return new Response(JSON.stringify({ keys: activeJwks }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }

    if (url === APPLE_TOKEN_URL) {
      const params = new URLSearchParams(String(init?.body ?? ""))

      expect(params.get("client_id")).toBe(APPLE_AUDIENCE)
      expect(params.get("grant_type")).toBe("authorization_code")
      await verifyClientSecretJwt(params.get("client_secret"), keys.clientSecretKey.publicKey, nowSeconds())
      const code = params.get("code") ?? ""
      const entry = validCodes.get(code)

      if (entry === undefined)
        return new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        })

      validCodes.delete(code)
      const idToken = await signIdentityToken({ sub: entry.sub })

      return new Response(
        JSON.stringify({ access_token: `at_${code}`, refresh_token: entry.refreshToken, id_token: idToken }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }

    if (url === APPLE_REVOKE_URL) {
      const params = new URLSearchParams(String(init?.body ?? ""))

      expect(params.get("client_id")).toBe(APPLE_AUDIENCE)
      await verifyClientSecretJwt(params.get("client_secret"), keys.clientSecretKey.publicKey, nowSeconds())
      revocations.push({ token: params.get("token") ?? "", tokenTypeHint: params.get("token_type_hint") })

      return new Response(null, { status: 200 })
    }

    if (url === PUSH_RELAY_URL) {
      const body = JSON.parse(String(init?.body ?? "{}")) as RelayCall

      expect(RELAY_SEALED_PATTERN.test(body.sealed)).toBe(true)
      relayCalls.push(body)

      return relayResponder(body)
    }

    throw new Error(`Unexpected fetch URL: ${url}`)
  }

  const env: Env = {
    DB: db,
    APPLE_KEY: keys.clientSecretKey.pem,
    APPLE_KEY_ID,
    APPLE_TEAM_ID,
    NEWS_SECRET,
  }

  const account = createAccount({ fetch: fakeFetch, now })

  const signedRequest = async (
    phone: TestPhone,
    method: string,
    pathname: string,
    body?: string | Uint8Array<ArrayBuffer>,
    options?: { readonly timestampOffsetSeconds?: number; readonly phoneIdOverride?: string },
  ) => {
    const bodyBytes = body === undefined ? new Uint8Array(0) : body instanceof Uint8Array ? body : encoder.encode(body)

    const authorization = await signPhoneAuth(
      phone,
      method,
      pathname,
      bodyBytes,
      nowSeconds() + (options?.timestampOffsetSeconds ?? 0),
      options?.phoneIdOverride,
    )

    const headers = new Headers({ authorization })

    if (body !== undefined)
      headers.set("content-type", body instanceof Uint8Array ? "application/octet-stream" : "application/json")

    return account.fetch(
      new Request(`https://account.vibest.dev${pathname}`, {
        method,
        headers,
        ...(body !== undefined && { body: bodyBytes }),
      }),
      env,
    )
  }

  const signInPhone = async (
    phone: TestPhone,
    options: {
      readonly sub?: string
      readonly email?: string
      readonly news?: boolean
      readonly pushToken?: string | null
      readonly tokenOverrides?: SignTokenOptions
    } = {},
  ) => {
    const identityToken = await signIdentityToken({
      sub: options.sub ?? "001764.apple-user-1",
      nonce: phone.id,
      email: options.email,
      ...options.tokenOverrides,
    })

    const payload = {
      identityToken,
      linkKey: phone.linkKey,
      sealKey: phone.sealKey,
      ...(options.pushToken !== undefined && { pushToken: options.pushToken }),
      ...(options.news !== undefined && { news: options.news }),
    }

    return signedRequest(phone, "POST", "/signin", JSON.stringify(payload))
  }

  return {
    env,
    account,
    now,
    advanceDays: (days: number) => {
      currentNowMs += days * DAY_MS
    },
    addRotatedKey: () => {
      activeJwks.push(keys.rsaRotated.publicJwk)
    },
    getJwksFetches: () => jwksFetches,
    registerAppleCode: (code: string, sub: string, refreshToken = `rt_${code}`) => {
      validCodes.set(code, { sub, refreshToken })
    },
    setRelayResponder: (fn: (call: RelayCall) => Promise<Response>) => {
      relayResponder = fn
    },
    revocations,
    relayCalls,
    signIdentityToken,
    signNotice,
    signedRequest,
    signInPhone,
  }
}
