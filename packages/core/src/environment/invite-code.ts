import { Environment } from "@vibest/schema/environment"
import { Result, Schema } from "effect"
import { Base64Url, Hex } from "effect/encoding"

export * as InviteCode from "./invite-code.ts"

export interface Invite {
  readonly publicKey: string
  readonly environmentId: Environment.Id
  readonly secret: string
  readonly relay: string
}

const PREFIX = "vbi1_"
const FIXED_BYTES = 80
const FIXED = /^(.{64})(.{8})(.{4})(.{4})(.{4})(.{12})(.{64})$/

export const address = ({ publicKey, relay }: Invite): Environment.Address => ({ type: "iroh", publicKey, relay })

export const encode = ({ publicKey, environmentId, secret, relay }: Invite) => {
  const fixed = Result.getOrThrow(Hex.decode(publicKey + environmentId.replaceAll("-", "") + secret))

  return PREFIX + Base64Url.encode(Uint8Array.from([...fixed, ...new TextEncoder().encode(relay)]))
}

export const decode = (code: string): Invite | undefined => {
  if (!code.startsWith(PREFIX)) return undefined
  const bytes = Result.getOrUndefined(Base64Url.decode(code.replace(PREFIX, "")))
  const fixed = bytes === undefined ? null : FIXED.exec(Hex.encode(bytes.subarray(0, FIXED_BYTES)))

  if (bytes === undefined || fixed === null) return undefined
  const [, publicKey, a, b, c, d, e, secret] = fixed
  const environmentId = [a, b, c, d, e].join("-")
  const relay = new TextDecoder().decode(bytes.subarray(FIXED_BYTES))

  if (!Schema.is(Environment.Id)(environmentId) || !/^https:\/\/\S+$/.test(relay)) return undefined

  return { publicKey: publicKey!, environmentId, secret: secret!, relay }
}
