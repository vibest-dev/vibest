import { Schema } from "effect"

import type { VibestPushNative } from "../modules/vibest-push/index.ts"
import type { DevicesDriver } from "../src/devices/driver.ts"

const SERVICE = "https://account.test"

interface Letter {
  readonly mode: number
  readonly from: string
  readonly to: string
  readonly json: string
}

interface Phone {
  readonly linkKey: string
  readonly sealKey: string
  pushToken: string | null
}

const letterOf = (sealed: string) => JSON.parse(sealed) as Letter

const Sent = Schema.fromJsonString(
  Schema.Struct({
    linkKey: Schema.optionalKey(Schema.String),
    sealKey: Schema.optionalKey(Schema.String),
    pushToken: Schema.optionalKey(Schema.NullOr(Schema.String)),
    news: Schema.optionalKey(Schema.Boolean),
    sealed: Schema.optionalKey(Schema.String),
    ring: Schema.optionalKey(Schema.String),
  }),
)

const answer = (status: number, json: string | null = null) => new Response(json, { status })

export const makeMailbox = () => {
  const phones = new Map<string, Phone>()
  const inbox = new Map<string, string[]>()
  const rings: string[] = []
  const tokens: (string | null)[] = []
  const state = { down: false, lettersDown: false }

  const signOut = (id: string) => {
    inbox.delete(id)

    return answer(phones.delete(id) ? 204 : 404)
  }

  const fetch = async (url: string, { method, headers, body }: RequestInit): Promise<Response> => {
    if (state.down) throw new TypeError("offline")

    const { pathname } = new URL(url)
    const caller = new Headers(headers).get("authorization") ?? ""
    const sent = Schema.decodeUnknownSync(Sent)(body ?? "{}")
    const [, , id = ""] = pathname.split("/")

    if (sent.pushToken !== undefined) tokens.push(sent.pushToken)

    if (pathname === "/signin") {
      phones.set(caller, {
        linkKey: sent.linkKey ?? "",
        sealKey: sent.sealKey ?? "",
        pushToken: sent.pushToken ?? null,
      })

      return answer(200, JSON.stringify({ phoneId: caller, news: sent.news }))
    }

    const own = phones.get(caller)

    if (own === undefined) return answer(401)

    if (pathname === "/phones") {
      const letters = (inbox.get(caller) ?? []).map((sealed, at) => ({ id: at, sealed }))

      inbox.delete(caller)

      return answer(
        200,
        JSON.stringify({
          phones: [...phones].map(([phoneId, { linkKey, sealKey, pushToken }]) => ({
            id: phoneId,
            linkKey,
            sealKey,
            canRing: pushToken !== null,
            seenOn: "2026-12-30",
          })),
          letters,
        }),
      )
    }

    if (pathname === "/phone") {
      if (sent.pushToken !== undefined) own.pushToken = sent.pushToken

      return answer(200, "{}")
    }

    if (pathname === "/account") {
      phones.clear()

      return answer(204)
    }

    if (method === "DELETE") return signOut(id)

    if (state.lettersDown) throw new TypeError("offline")

    if (!phones.has(id)) return answer(404)

    inbox.set(id, [...(inbox.get(id) ?? []), sent.sealed ?? ""])

    if (sent.ring !== undefined) rings.push(sent.ring)

    return answer(201, "{}")
  }

  const reset = () => {
    phones.clear()
    inbox.clear()
    rings.length = 0
    tokens.length = 0
    state.down = false
    state.lettersDown = false
  }

  return { phones, inbox, rings, tokens, state, fetch, reset }
}

const digitsOf = (text: string): string => {
  let sum = 0

  for (const letter of text) sum = (sum * 31 + letter.charCodeAt(0)) % 1_000_000

  const digits = String(sum).padStart(6, "0")

  return `${digits.slice(0, 3)} ${digits.slice(3)}`
}

const phoneIdOf = (linkKey: string) => `f${linkKey.slice(1)}`

export const makeDriver = (name: string) => {
  const linkKey = [...name]
    .map((letter) => letter.charCodeAt(0).toString(16))
    .join("")
    .padEnd(64, "0")

  const own = { linkKey, sealKey: `${name}-seal`, phoneId: phoneIdOf(linkKey) }
  const appleCalls: { readonly nonce: string | null; readonly requestEmail: boolean }[] = []
  let made = 0

  const seal = (mode: number) => async (json: string, to: string) =>
    JSON.stringify({ mode, from: own.sealKey, to, json } satisfies Letter)

  const native: Omit<VibestPushNative, "publicKey"> = {
    deviceIdentity: async () => own,
    phoneId: async (key) => phoneIdOf(key),
    signRequest: async () => own.phoneId,
    randomHex: async () => `${name}-${(made += 1)}`,
    pairCommit: async (...parts) => `commit(${parts.join()})`,
    pairCode: async (...parts) => digitsOf(parts.join()),
    sealBaseLetter: seal(1),
    sealAuthLetter: seal(2),
    sealRing: seal(1),
    letterMode: async (sealed) => letterOf(sealed).mode,
    openBaseLetter: async (sealed) => letterOf(sealed).json,
    openAuthLetter: async (sealed, trusted) => {
      const { from, json } = letterOf(sealed)

      return trusted.includes(from) ? { senderSealKey: from, json } : null
    },
    signInWithApple: async (nonce, requestEmail) => {
      appleCalls.push({ nonce, requestEmail })

      return { identityToken: "apple", authorizationCode: "code" }
    },
  }

  const driver: DevicesDriver = {
    serviceUrl: SERVICE,
    deviceName: () => name,
    now: () => Date.now(),
    readLinkKey: async () => new Uint8Array(32),
    native,
  }

  return { ...own, driver, appleCalls }
}
