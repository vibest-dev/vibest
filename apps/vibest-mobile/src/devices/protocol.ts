import { Option, Schema } from "effect"

export const ACCOUNT_SERVICE_URL = "https://account.vibest.dev"

export const LETTER_MODE_BASE = 1

export const LETTER_MODE_AUTH = 2

export const LETTER_PLAINTEXT_BYTES = 4047

export const RING_PAYLOAD = JSON.stringify({
  title: "Vibest",
  body: "A new device wants your computers",
  screen: "devices",
})

export const SignInResponse = Schema.Struct({
  personId: Schema.String,
  phoneId: Schema.String,
  news: Schema.Boolean,
})

export type SignInResponse = typeof SignInResponse.Type

export const ServerPhone = Schema.Struct({
  id: Schema.String,
  linkKey: Schema.String,
  sealKey: Schema.String,
  canRing: Schema.Boolean,
  seenOn: Schema.String,
})

export type ServerPhone = typeof ServerPhone.Type

export const ServerLetter = Schema.Struct({
  id: Schema.Number,
  sealed: Schema.String,
})

export type ServerLetter = typeof ServerLetter.Type

export const ReadPhonesResponse = Schema.Struct({
  phones: Schema.Array(ServerPhone),
  letters: Schema.Array(ServerLetter),
})

export type ReadPhonesResponse = typeof ReadPhonesResponse.Type

export const RenewResponse = Schema.Struct({
  seenOn: Schema.String,
  canRing: Schema.Boolean,
})

export type RenewResponse = typeof RenewResponse.Type

export const PairCommitLetter = Schema.Struct({
  type: Schema.Literal("pair.commit"),
  pairId: Schema.String,
  from: Schema.String,
  commit: Schema.String,
})

export type PairCommitLetter = typeof PairCommitLetter.Type

export const PairRevealLetter = Schema.Struct({
  type: Schema.Literal("pair.reveal"),
  pairId: Schema.String,
  from: Schema.String,
  name: Schema.String,
  linkKey: Schema.String,
  sealKey: Schema.String,
  nonce: Schema.String,
})

export type PairRevealLetter = typeof PairRevealLetter.Type

export const BaseLetterPayload = Schema.Union([PairCommitLetter, PairRevealLetter])

export type BaseLetterPayload = typeof BaseLetterPayload.Type

export const SharedComputer = Schema.Struct({
  environmentId: Schema.String,
  deviceId: Schema.String,
  senderDeviceId: Schema.String,
  name: Schema.String,
  publicKey: Schema.String,
  relays: Schema.NonEmptyArray(Schema.String),
})

export type SharedComputer = typeof SharedComputer.Type

export const ComputersLetter = Schema.Struct({
  type: Schema.Literal("computers"),
  name: Schema.String,
  computers: Schema.Array(SharedComputer),
  pending: Schema.optionalKey(Schema.Array(Schema.String)),
  tooOld: Schema.optionalKey(Schema.Array(Schema.String)),
})

export type ComputersLetter = typeof ComputersLetter.Type

export const ComputerRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
})

export type ComputerRef = typeof ComputerRef.Type

export const AccountRecord = Schema.Struct({
  personId: Schema.String,
  phoneId: Schema.String,
  linkKey: Schema.String,
  sealKey: Schema.String,
  news: Schema.Boolean,
  seenOn: Schema.optionalKey(Schema.String),
})

export type AccountRecord = typeof AccountRecord.Type

export const TrustedPeer = Schema.Struct({
  phoneId: Schema.String,
  linkKey: Schema.String,
  sealKey: Schema.String,
  name: Schema.String,
  trustedAt: Schema.Number,
  computers: Schema.Record(Schema.String, Schema.String),
  pendingComputers: Schema.Array(ComputerRef),
  needsUpgradeComputers: Schema.Array(ComputerRef),
})

export type TrustedPeer = typeof TrustedPeer.Type

export const ActivePairing = Schema.Struct({
  pairId: Schema.String,
  role: Schema.Literals(["new", "existing"]),
  peerPhoneId: Schema.String,
  peerSealKeyFromServer: Schema.String,
  ownNonce: Schema.String,
  ownCommit: Schema.String,
  peerCommit: Schema.optionalKey(Schema.String),
  peerLinkKey: Schema.optionalKey(Schema.String),
  peerSealKey: Schema.optionalKey(Schema.String),
  peerName: Schema.optionalKey(Schema.String),
  code: Schema.optionalKey(Schema.String),
  stage: Schema.Literals(["committed", "revealed", "confirm"]),
})

export type ActivePairing = typeof ActivePairing.Type

export const IncomingPending = Schema.Struct({
  senderName: Schema.String,
  computers: Schema.Array(Schema.String),
})

export type IncomingPending = typeof IncomingPending.Type

export const DevicesRecord = Schema.Struct({
  account: Schema.NullOr(AccountRecord),
  trusted: Schema.Record(Schema.String, TrustedPeer),
  pairings: Schema.Array(ActivePairing),
  finishedPairIds: Schema.Array(Schema.String),
  unopenedAuthLetters: Schema.Array(Schema.String),
  incomingPending: Schema.Record(Schema.String, IncomingPending),
  incomingTooOld: Schema.Record(Schema.String, Schema.Array(Schema.String)),
})

export type DevicesRecord = typeof DevicesRecord.Type

export const EMPTY_RECORD: DevicesRecord = {
  account: null,
  trusted: {},
  pairings: [],
  finishedPairIds: [],
  unopenedAuthLetters: [],
  incomingPending: {},
  incomingTooOld: {},
}

const decodeBaseLetterOption = Schema.decodeUnknownOption(Schema.fromJsonString(BaseLetterPayload))

const decodeComputersLetterOption = Schema.decodeUnknownOption(Schema.fromJsonString(ComputersLetter))

const decodeRecordOption = Schema.decodeUnknownOption(Schema.fromJsonString(DevicesRecord))

const decodeSignInOption = Schema.decodeUnknownOption(Schema.fromJsonString(SignInResponse))

const decodeReadPhonesOption = Schema.decodeUnknownOption(Schema.fromJsonString(ReadPhonesResponse))

const decodeRenewOption = Schema.decodeUnknownOption(Schema.fromJsonString(RenewResponse))

export const parseBaseLetter = (json: string): BaseLetterPayload | null =>
  Option.getOrNull(decodeBaseLetterOption(json))

export const parseComputersLetter = (json: string): ComputersLetter | null =>
  Option.getOrNull(decodeComputersLetterOption(json))

export const parseRecord = (json: string | null): DevicesRecord =>
  json === null ? EMPTY_RECORD : Option.getOrElse(decodeRecordOption(json), () => EMPTY_RECORD)

export const parseSignInResponse = (json: string): SignInResponse | null => Option.getOrNull(decodeSignInOption(json))

export const parseReadPhonesResponse = (json: string): ReadPhonesResponse | null =>
  Option.getOrNull(decodeReadPhonesOption(json))

export const parseRenewResponse = (json: string): RenewResponse | null => Option.getOrNull(decodeRenewOption(json))

const encoder = new TextEncoder()

const utf8Bytes = (text: string): number => encoder.encode(text).byteLength

export const packComputersLetters = (
  name: string,
  computers: readonly SharedComputer[],
  pending: readonly string[] = [],
  tooOld: readonly string[] = [],
): readonly string[] => {
  const safeName = name.slice(0, 80)

  const format = (batch: readonly SharedComputer[], includeMeta: boolean): string =>
    JSON.stringify({
      type: "computers",
      name: safeName,
      computers: batch,
      ...(includeMeta && { pending, tooOld }),
    })

  if (computers.length === 0) return [format([], true)]

  const out: string[] = []
  let batch: SharedComputer[] = []

  for (const computer of computers) {
    const candidate = [...batch, computer]
    const includeMeta = out.length === 0

    if (utf8Bytes(format(candidate, includeMeta)) <= LETTER_PLAINTEXT_BYTES) {
      batch = candidate
      continue
    }

    if (batch.length > 0) {
      out.push(format(batch, includeMeta))
      batch = [computer]
      continue
    }

    if (includeMeta && utf8Bytes(format([], true)) <= LETTER_PLAINTEXT_BYTES) {
      out.push(format([], true))
      batch = [computer]
    }
  }

  if (batch.length > 0) out.push(format(batch, out.length === 0))

  return out
}

export const formatNameList = (names: readonly string[]): string => {
  if (names.length === 0) return ""

  if (names.length === 1) return names[0]!

  if (names.length === 2) return `${names[0]} and ${names[1]}`

  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`
}
