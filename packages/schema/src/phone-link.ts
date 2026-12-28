import { Option, Schema } from "effect"

import { Id as EnvironmentId } from "./environment-id.ts"

export * as PhoneLink from "./phone-link.ts"

export const ALPN = { pipe: "vibest/pipe/1", redeem: "vibest/redeem/1" } as const

export const Peer = Schema.Struct({
  publicKey: Schema.String,
  relays: Schema.NonEmptyArray(Schema.String),
  addresses: Schema.optionalKey(Schema.Array(Schema.String)),
})

export type Peer = typeof Peer.Type

export interface Link extends Peer {
  readonly secret: string
}

const PREFIX = "vibest://connect?link="
const PARTS = /^([0-9a-f]{64})\.([0-9a-f]{32})\.(https?:\/\/[^\s,]+(?:,https?:\/\/[^\s,]+)*)((?:,[\d.]+:\d+)*)$/

const percentDecoded = Option.liftThrowable(decodeURIComponent)

export const encode = ({ publicKey, secret, relays, addresses = [] }: Link) =>
  `${PREFIX}${encodeURIComponent(`${publicKey}.${secret}.${[...relays, ...addresses].join(",")}`)}`

export const decode = (text: string): Link | undefined => {
  const given = text.trim()
  const parts = given.startsWith(PREFIX) ? percentDecoded(given.slice(PREFIX.length)) : Option.some(given)
  const found = PARTS.exec(Option.getOrElse(parts, () => ""))

  if (found === null) return undefined
  const [, publicKey = "", secret = "", relays = "", direct = ""] = found
  const [home = "", ...own] = relays.split(",")
  const addresses = direct.split(",").slice(1)

  return { publicKey, secret, relays: [home, ...own], ...(addresses.length > 0 && { addresses }) }
}

export const RedeemInput = Schema.Struct({
  secret: Schema.NonEmptyString,
  name: Schema.NonEmptyString.check(Schema.isMaxLength(80)),
})

export type RedeemInput = typeof RedeemInput.Type

export const Redeemed = Schema.Struct({ phoneId: EnvironmentId, environmentId: EnvironmentId, name: Schema.String })

export type Redeemed = typeof Redeemed.Type
