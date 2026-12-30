import http from "node:http"
import type { AddressInfo } from "node:net"

import { decodeBase64, decodeHex, sha256Hex } from "./devices-crypto-web.ts"

const encoder = new TextEncoder()

const AUTH_PATTERN = /^Ed25519 ([0-9a-f]{64})\.(\d{1,12})\.([A-Za-z0-9_-]{86})$/
const HEX_32 = /^[0-9a-f]{64}$/
const SEAL_KEY = /^[A-Za-z0-9+/]{43}=$/
const LETTER_SEALED = /^[A-Za-z0-9+/]{5462}==$/
const RING_SEALED = /^[A-Za-z0-9+/]{2795}=$/

interface StoredPerson {
  readonly id: string
  readonly appleId: string
  email: string | null
  newsOn: string | null
}

interface StoredPhone {
  readonly id: string
  readonly personId: string
  linkKey: string
  sealKey: string
  pushToken: string | null
  seenOn: string
}

interface StoredLetter {
  readonly id: number
  readonly phoneId: string
  readonly sealed: string
}

export interface RingDelivery {
  readonly token: string
  readonly sealed: string
}

const verifySignature = async (
  header: string | undefined,
  linkKeyHex: string,
  method: string,
  pathname: string,
  body: Uint8Array<ArrayBuffer>,
  nowSeconds: number,
): Promise<string | null> => {
  const match = header === undefined ? null : AUTH_PATTERN.exec(header.trim())

  if (match === null) return null
  const [, phoneId, tsText, sigText] = match
  const timestamp = Number(tsText)

  if (phoneId === undefined || sigText === undefined || Math.abs(nowSeconds - timestamp) > 300) return null
  const bodyHash = await sha256Hex(body)
  const msg = encoder.encode(`vibest-account-v1\n${method}\n${pathname}\n${timestamp}\n${bodyHash}`)
  const key = await crypto.subtle.importKey("raw", decodeHex(linkKeyHex), { name: "Ed25519" }, false, ["verify"])
  const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, decodeBase64(sigText), msg)

  return ok ? phoneId : null
}

const readBody = async (req: http.IncomingMessage): Promise<Uint8Array<ArrayBuffer>> => {
  const chunks: Buffer[] = []

  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  const buf = Buffer.concat(chunks)

  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

export const startLoopbackAccountServer = async () => {
  const people = new Map<string, StoredPerson>()
  const phones = new Map<string, StoredPhone>()
  const letters: StoredLetter[] = []
  const rings: RingDelivery[] = []
  const deletedCodes: string[] = []
  const state = { down: false, nowMs: Date.parse("2027-02-03T12:00:00Z"), nextLetterId: 1, nextPerson: 1 }

  const today = () => new Date(state.nowMs).toISOString().slice(0, 10)
  const nowSeconds = () => Math.floor(state.nowMs / 1000)

  const corsHeaders = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
  }

  const replyJson = (res: http.ServerResponse, status: number, body: string) => {
    res.writeHead(status, { ...corsHeaders, "content-type": "application/json", "cache-control": "no-store" })
    res.end(body)
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      const method = req.method ?? "GET"

      if (method === "OPTIONS") {
        res.writeHead(204, corsHeaders)
        res.end()

        return
      }

      if (state.down) {
        replyJson(res, 503, JSON.stringify({ error: "unavailable" }))

        return
      }

      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname
      const bodyBytes = await readBody(req)
      const bodyText = new TextDecoder().decode(bodyBytes)

      if (method === "POST" && pathname === "/signin") {
        const data = JSON.parse(bodyText) as {
          readonly identityToken?: string
          readonly linkKey?: string
          readonly sealKey?: string
          readonly pushToken?: string | null
          readonly news?: boolean
        }

        if (
          !data.identityToken ||
          !data.linkKey ||
          !HEX_32.test(data.linkKey) ||
          !data.sealKey ||
          !SEAL_KEY.test(data.sealKey)
        ) {
          replyJson(res, 400, JSON.stringify({ error: "bad_request" }))

          return
        }

        const expectedId = await sha256Hex(decodeHex(data.linkKey))

        const verified = await verifySignature(
          req.headers.authorization,
          data.linkKey,
          method,
          pathname,
          bodyBytes,
          nowSeconds(),
        )

        if (verified !== expectedId) {
          replyJson(res, 401, JSON.stringify({ error: "unauthorized" }))

          return
        }

        const claims = JSON.parse(data.identityToken) as {
          readonly sub?: string
          readonly nonce?: string
          readonly email?: string
        }

        if (!claims.sub || claims.nonce !== expectedId) {
          replyJson(res, 401, JSON.stringify({ error: "invalid_token" }))

          return
        }

        let person = [...people.values()].find((each) => each.appleId === claims.sub)

        if (person === undefined) {
          const id = `p_test_${state.nextPerson++}`

          person = { id, appleId: claims.sub, email: null, newsOn: null }
          people.set(id, person)
        }

        if (data.news === true && claims.email !== undefined) {
          person.email = claims.email
          person.newsOn = today()
        }

        const existing = phones.get(expectedId)

        phones.set(expectedId, {
          id: expectedId,
          personId: person.id,
          linkKey: data.linkKey,
          sealKey: data.sealKey,
          pushToken: data.pushToken === undefined ? (existing?.pushToken ?? null) : data.pushToken,
          seenOn: existing?.seenOn ?? today(),
        })

        replyJson(res, 200, JSON.stringify({ personId: person.id, phoneId: expectedId, news: person.email !== null }))

        return
      }

      const authMatch = req.headers.authorization === undefined ? null : AUTH_PATTERN.exec(req.headers.authorization)
      const caller = authMatch?.[1] === undefined ? undefined : phones.get(authMatch[1])

      if (
        caller === undefined ||
        (await verifySignature(
          req.headers.authorization,
          caller.linkKey,
          method,
          pathname,
          bodyBytes,
          nowSeconds(),
        )) !== caller.id
      ) {
        replyJson(res, 401, JSON.stringify({ error: "unauthorized" }))

        return
      }

      if (method === "GET" && pathname === "/phones") {
        const list = [...phones.values()]
          .flatMap((each) =>
            each.personId === caller.personId
              ? [
                  {
                    id: each.id,
                    linkKey: each.linkKey,
                    sealKey: each.sealKey,
                    canRing: each.pushToken !== null,
                    seenOn: each.seenOn,
                  },
                ]
              : [],
          )
          .sort((a, b) => a.id.localeCompare(b.id))

        const inbox = letters.flatMap((each) =>
          each.phoneId === caller.id ? [{ id: each.id, sealed: each.sealed }] : [],
        )

        for (let i = letters.length - 1; i >= 0; i -= 1) {
          if (letters[i]!.phoneId === caller.id) letters.splice(i, 1)
        }

        replyJson(res, 200, JSON.stringify({ phones: list, letters: inbox }))

        return
      }

      const letterMatch = /^\/phones\/([0-9a-f]{64})\/letters$/.exec(pathname)

      if (method === "POST" && letterMatch !== null) {
        const recipientId = letterMatch[1]!
        const recipient = phones.get(recipientId)

        if (recipientId === caller.id) {
          replyJson(res, 400, JSON.stringify({ error: "bad_request" }))

          return
        }

        if (recipient === undefined || recipient.personId !== caller.personId) {
          replyJson(res, 404, JSON.stringify({ error: "not_found" }))

          return
        }

        const data = JSON.parse(bodyText) as { readonly sealed?: string; readonly ring?: string }

        if (
          !data.sealed ||
          !LETTER_SEALED.test(data.sealed) ||
          (data.ring !== undefined && !RING_SEALED.test(data.ring))
        ) {
          replyJson(res, 400, JSON.stringify({ error: "bad_request" }))

          return
        }

        const id = state.nextLetterId++

        letters.push({ id, phoneId: recipient.id, sealed: data.sealed })

        if (data.ring !== undefined && recipient.pushToken !== null)
          rings.push({ token: recipient.pushToken, sealed: data.ring })

        replyJson(res, 201, JSON.stringify({ id }))

        return
      }

      if (method === "PATCH" && pathname === "/phone") {
        const data = JSON.parse(bodyText) as { readonly pushToken?: string | null; readonly news?: false }

        if (data.pushToken !== undefined) caller.pushToken = data.pushToken

        if (data.news === false) {
          const person = people.get(caller.personId)

          if (person !== undefined) {
            person.email = null
            person.newsOn = null
          }
        }

        const days = Math.floor(
          (Date.parse(`${today()}T00:00:00Z`) - Date.parse(`${caller.seenOn}T00:00:00Z`)) / 86_400_000,
        )

        if (days >= 7) caller.seenOn = today()

        replyJson(res, 200, JSON.stringify({ seenOn: caller.seenOn, canRing: caller.pushToken !== null }))

        return
      }

      const removeMatch = /^\/phones\/([0-9a-f]{64})$/.exec(pathname)

      if (method === "DELETE" && removeMatch !== null) {
        const target = phones.get(removeMatch[1]!)

        if (target === undefined || target.personId !== caller.personId) {
          replyJson(res, 404, JSON.stringify({ error: "not_found" }))

          return
        }

        phones.delete(target.id)

        for (let i = letters.length - 1; i >= 0; i -= 1) {
          if (letters[i]!.phoneId === target.id) letters.splice(i, 1)
        }

        res.writeHead(204, { ...corsHeaders, "cache-control": "no-store" })
        res.end()

        return
      }

      if (method === "DELETE" && pathname === "/account") {
        const data = JSON.parse(bodyText) as { readonly authorizationCode?: string }

        if (!data.authorizationCode) {
          replyJson(res, 400, JSON.stringify({ error: "bad_request" }))

          return
        }

        deletedCodes.push(data.authorizationCode)
        const personId = caller.personId

        people.delete(personId)

        for (const [id, phone] of phones.entries()) {
          if (phone.personId !== personId) continue
          phones.delete(id)

          for (let i = letters.length - 1; i >= 0; i -= 1) {
            if (letters[i]!.phoneId === id) letters.splice(i, 1)
          }
        }

        res.writeHead(204, { ...corsHeaders, "cache-control": "no-store" })
        res.end()

        return
      }

      replyJson(res, 404, JSON.stringify({ error: "not_found" }))
    })()
  })

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve)
  })

  const { port } = server.address() as AddressInfo
  const url = `http://127.0.0.1:${port}`
  let closed = false

  return {
    url,
    state,
    people,
    phones,
    letters,
    rings,
    deletedCodes,
    close: () => {
      if (closed) return Promise.resolve()

      closed = true

      return new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
    },
  }
}
