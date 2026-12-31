import type { DevicesDriver } from "./driver.ts"
import {
  type AccountRecord,
  type ActivePairing,
  type BaseLetterPayload,
  type PairCommitLetter,
  type PairRevealLetter,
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
    const authorization = await driver.native.signRequest(await driver.readLinkKey(), method, path, timestamp, payload)

    const headers = new Headers({ authorization })

    if (body !== undefined) headers.set("content-type", "application/json")

    const response = await fetch(`${driver.serviceUrl}${path}`, {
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
    const pairId = await driver.native.randomHex(16)
    const ownNonce = await driver.native.randomHex(32)
    const ownCommit = await driver.native.pairCommit(account.linkKey, account.sealKey, ownNonce)

    added.push({
      pairId,
      role: "new",
      peerPhoneId: target.id,
      peerSealKeyFromServer: target.sealKey,
      ownNonce,
      stage: "committed",
    })

    const sealed = await driver.native.sealBaseLetter(
      JSON.stringify({ type: "pair.commit", pairId, from: account.phoneId, commit: ownCommit }),
      target.sealKey,
    )

    const ring = target.canRing ? await driver.native.sealRing(RING_PAYLOAD, target.sealKey) : undefined

    outgoing.push({ recipientId: target.id, sealed, ...(ring !== undefined && { ring }) })
  }

  return { pairings: [...existingPairings, ...added], outgoing }
}

const sealReveal = (
  driver: DevicesDriver,
  account: AccountRecord,
  { pairId, ownNonce }: ActivePairing,
  recipientSealKey: string,
): Promise<string> =>
  driver.native.sealBaseLetter(
    JSON.stringify({
      type: "pair.reveal",
      pairId,
      from: account.phoneId,
      name: driver.deviceName(),
      linkKey: account.linkKey,
      sealKey: account.sealKey,
      nonce: ownNonce,
    }),
    recipientSealKey,
  )

const receiveCommit = async (
  driver: DevicesDriver,
  account: AccountRecord,
  serverPhones: readonly ServerPhone[],
  pairings: readonly ActivePairing[],
  { pairId, from, commit }: PairCommitLetter,
): Promise<PairingStepResult | null> => {
  const known = pairings.find((each) => each.pairId === pairId)

  if (known !== undefined) {
    if (known.role !== "new" || known.stage !== "committed" || known.peerPhoneId !== from) return null

    return {
      pairings: pairings.map((each) => (each === known ? { ...known, peerCommit: commit, stage: "revealed" } : each)),
      outgoing: [{ recipientId: from, sealed: await sealReveal(driver, account, known, known.peerSealKeyFromServer) }],
    }
  }

  const sender = serverPhones.find((phone) => phone.id === from)

  if (sender === undefined) return null

  const ownNonce = await driver.native.randomHex(32)
  const ownCommit = await driver.native.pairCommit(account.linkKey, account.sealKey, ownNonce)

  const sealed = await driver.native.sealBaseLetter(
    JSON.stringify({ type: "pair.commit", pairId, from: account.phoneId, commit: ownCommit }),
    sender.sealKey,
  )

  const askedBefore = (each: ActivePairing) => each.role === "existing" && each.peerPhoneId === from

  return {
    pairings: [
      ...pairings.filter((each) => !askedBefore(each)),
      {
        pairId,
        role: "existing",
        peerPhoneId: from,
        peerSealKeyFromServer: sender.sealKey,
        ownNonce,
        peerCommit: commit,
        stage: "committed",
      },
    ],
    outgoing: [{ recipientId: from, sealed }],
  }
}

const isRevealed = async (
  driver: DevicesDriver,
  pairing: ActivePairing,
  reveal: PairRevealLetter,
): Promise<boolean> => {
  try {
    return (
      (await driver.native.phoneId(reveal.linkKey)) === reveal.from &&
      (await driver.native.pairCommit(reveal.linkKey, reveal.sealKey, reveal.nonce)) === pairing.peerCommit
    )
  } catch {
    return false
  }
}

const receiveReveal = async (
  driver: DevicesDriver,
  account: AccountRecord,
  pairings: readonly ActivePairing[],
  reveal: PairRevealLetter,
): Promise<PairingStepResult | null> => {
  const pairing = pairings.find((each) => each.pairId === reveal.pairId)
  const answers = pairing?.role === "existing"

  if (pairing?.peerPhoneId !== reveal.from || pairing.stage !== (answers ? "committed" : "revealed")) return null

  if (!(await isRevealed(driver, pairing, reveal)))
    return { pairings: pairings.filter((each) => each !== pairing), outgoing: [], abortedPairId: pairing.pairId }

  const own = [account.linkKey, account.sealKey, pairing.ownNonce] as const
  const theirs = [reveal.linkKey, reveal.sealKey, reveal.nonce] as const
  const code = await (answers ? driver.native.pairCode(...theirs, ...own) : driver.native.pairCode(...own, ...theirs))

  const confirm: ActivePairing = {
    ...pairing,
    peerLinkKey: reveal.linkKey,
    peerSealKey: reveal.sealKey,
    peerName: reveal.name.slice(0, 80),
    code,
    stage: "confirm",
  }

  return {
    pairings: pairings.map((each) => (each === pairing ? confirm : each)),
    outgoing: answers
      ? [{ recipientId: reveal.from, sealed: await sealReveal(driver, account, pairing, reveal.sealKey) }]
      : [],
  }
}

export const advancePairingLetter = async (
  driver: DevicesDriver,
  account: AccountRecord,
  serverPhones: readonly ServerPhone[],
  pairings: readonly ActivePairing[],
  payload: BaseLetterPayload,
): Promise<PairingStepResult | null> => {
  if (payload.from === account.phoneId) return null

  return payload.type === "pair.commit"
    ? receiveCommit(driver, account, serverPhones, pairings, payload)
    : receiveReveal(driver, account, pairings, payload)
}
