import type { DevicesDriver } from "./driver.ts"
import {
  type AccountRecord,
  type ActivePairing,
  type BaseLetterPayload,
  type ServerPhone,
  type TrustedPeer,
  RING_PAYLOAD,
} from "./protocol.ts"

export type SignedHttpResult =
  | { readonly ok: true; readonly status: number; readonly text: string }
  | { readonly ok: false; readonly status: number }

export const signedFetch = async (
  driver: DevicesDriver,
  method: string,
  path: string,
  body?: string,
): Promise<SignedHttpResult> => {
  try {
    const payload = body ?? ""
    const timestamp = Math.floor(driver.now() / 1000)
    const authorization = await driver.signRequest(method, path, timestamp, payload)

    const headers = new Headers({ authorization })

    if (body !== undefined) headers.set("content-type", "application/json")

    const response = await driver.fetch(`${driver.serviceUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined && { body }),
    })

    const text = response.status === 204 ? "" : await response.text()

    if (response.status >= 200 && response.status < 300) return { ok: true, status: response.status, text }

    return { ok: false, status: response.status }
  } catch {
    return { ok: false, status: 0 }
  }
}

export interface OutgoingLetter {
  readonly recipientId: string
  readonly sealed: string
  readonly ring?: string
}

export interface PairingStepResult {
  readonly pairings: readonly ActivePairing[]
  readonly outgoing: readonly OutgoingLetter[]
  readonly abortedPairId?: string
}

export const buildInitialPairings = async (
  driver: DevicesDriver,
  account: AccountRecord,
  serverPhones: readonly ServerPhone[],
  trusted: Readonly<Record<string, TrustedPeer>>,
  existingPairings: readonly ActivePairing[],
): Promise<PairingStepResult> => {
  const targets = serverPhones.filter(
    (phone) =>
      phone.id !== account.phoneId &&
      trusted[phone.id] === undefined &&
      !existingPairings.some((each) => each.peerPhoneId === phone.id),
  )

  const added: ActivePairing[] = []
  const outgoing: OutgoingLetter[] = []

  for (const target of targets) {
    const pairId = await driver.randomHex(16)
    const ownNonce = await driver.randomHex(32)
    const ownCommit = await driver.pairCommit(account.linkKey, account.sealKey, ownNonce)

    added.push({
      pairId,
      role: "new",
      peerPhoneId: target.id,
      peerSealKeyFromServer: target.sealKey,
      ownNonce,
      ownCommit,
      stage: "committed",
    })

    const sealed = await driver.sealBaseLetter(
      JSON.stringify({ type: "pair.commit", pairId, from: account.phoneId, commit: ownCommit }),
      target.sealKey,
    )

    const ring = target.canRing ? await driver.sealRing(RING_PAYLOAD, target.sealKey) : undefined

    outgoing.push({ recipientId: target.id, sealed, ...(ring !== undefined && { ring }) })
  }

  return { pairings: [...existingPairings, ...added], outgoing }
}

export const advancePairingLetter = async (
  driver: DevicesDriver,
  account: AccountRecord,
  serverPhones: readonly ServerPhone[],
  pairings: readonly ActivePairing[],
  payload: BaseLetterPayload,
): Promise<PairingStepResult | null> => {
  if (payload.from === account.phoneId) return null

  if (payload.type === "pair.commit") {
    const existing = pairings.find((each) => each.pairId === payload.pairId)

    if (existing !== undefined) {
      if (existing.role !== "new" || existing.stage !== "committed" || existing.peerPhoneId !== payload.from)
        return null

      const updated: ActivePairing = { ...existing, peerCommit: payload.commit, stage: "revealed" }

      const sealed = await driver.sealBaseLetter(
        JSON.stringify({
          type: "pair.reveal",
          pairId: payload.pairId,
          from: account.phoneId,
          name: driver.deviceName(),
          linkKey: account.linkKey,
          sealKey: account.sealKey,
          nonce: existing.ownNonce,
        }),
        existing.peerSealKeyFromServer,
      )

      return {
        pairings: pairings.map((each) => (each.pairId === payload.pairId ? updated : each)),
        outgoing: [{ recipientId: existing.peerPhoneId, sealed }],
      }
    }

    const sender = serverPhones.find((phone) => phone.id === payload.from)

    if (sender === undefined) return null

    const ownNonce = await driver.randomHex(32)
    const ownCommit = await driver.pairCommit(account.linkKey, account.sealKey, ownNonce)

    const incoming: ActivePairing = {
      pairId: payload.pairId,
      role: "existing",
      peerPhoneId: payload.from,
      peerSealKeyFromServer: sender.sealKey,
      ownNonce,
      ownCommit,
      peerCommit: payload.commit,
      stage: "committed",
    }

    const sealed = await driver.sealBaseLetter(
      JSON.stringify({ type: "pair.commit", pairId: payload.pairId, from: account.phoneId, commit: ownCommit }),
      sender.sealKey,
    )

    return {
      pairings: [...pairings, incoming],
      outgoing: [{ recipientId: sender.id, sealed }],
    }
  }

  const pairing = pairings.find((each) => each.pairId === payload.pairId)

  if (pairing === undefined || pairing.peerPhoneId !== payload.from || pairing.peerCommit === undefined) return null

  let verifiedPhoneId: string
  let verifiedCommit: string

  try {
    verifiedPhoneId = await driver.phoneId(payload.linkKey)
    verifiedCommit = await driver.pairCommit(payload.linkKey, payload.sealKey, payload.nonce)
  } catch {
    return {
      pairings: pairings.filter((each) => each.pairId !== payload.pairId),
      outgoing: [],
      abortedPairId: payload.pairId,
    }
  }

  if (verifiedPhoneId !== payload.from || verifiedCommit !== pairing.peerCommit) {
    return {
      pairings: pairings.filter((each) => each.pairId !== payload.pairId),
      outgoing: [],
      abortedPairId: payload.pairId,
    }
  }

  if (pairing.role === "existing" && pairing.stage === "committed") {
    const code = await driver.pairCode(
      payload.linkKey,
      payload.sealKey,
      payload.nonce,
      account.linkKey,
      account.sealKey,
      pairing.ownNonce,
    )

    const updated: ActivePairing = {
      ...pairing,
      peerLinkKey: payload.linkKey,
      peerSealKey: payload.sealKey,
      peerName: payload.name.slice(0, 80),
      code,
      stage: "confirm",
    }

    const sealed = await driver.sealBaseLetter(
      JSON.stringify({
        type: "pair.reveal",
        pairId: payload.pairId,
        from: account.phoneId,
        name: driver.deviceName(),
        linkKey: account.linkKey,
        sealKey: account.sealKey,
        nonce: pairing.ownNonce,
      }),
      payload.sealKey,
    )

    return {
      pairings: pairings.map((each) => (each.pairId === payload.pairId ? updated : each)),
      outgoing: [{ recipientId: pairing.peerPhoneId, sealed }],
    }
  }

  if (pairing.role === "new" && pairing.stage === "revealed") {
    const code = await driver.pairCode(
      account.linkKey,
      account.sealKey,
      pairing.ownNonce,
      payload.linkKey,
      payload.sealKey,
      payload.nonce,
    )

    const updated: ActivePairing = {
      ...pairing,
      peerLinkKey: payload.linkKey,
      peerSealKey: payload.sealKey,
      peerName: payload.name.slice(0, 80),
      code,
      stage: "confirm",
    }

    return {
      pairings: pairings.map((each) => (each.pairId === payload.pairId ? updated : each)),
      outgoing: [],
    }
  }

  return null
}
