import { Schema } from "effect"

import { Id as EnvironmentId } from "./environment-id.ts"
import { GuidedError } from "./error.ts"
import { generatedId } from "./id.ts"

export * as Device from "./device.ts"

export const ID = Schema.String.check(Schema.isPattern(generatedId("dev"))).pipe(
  Schema.brand("Device.ID"),
  Schema.annotate({ identifier: "DeviceId" }),
)

export type ID = typeof ID.Type

export const Info = Schema.Struct({
  deviceId: ID,
  name: Schema.String.annotate({ description: "The phone's own name" }),
  createdAt: Schema.Number,
  usedAt: Schema.Number.annotate({ description: "When it was last used, to the day; it is signed out 30 days later" }),
}).annotate({ identifier: "DeviceInfo" })

export type Info = typeof Info.Type

export const Invite = Schema.Struct({
  url: Schema.String.annotate({
    description: "The one-time link to show as a QR code. The Vibest phone app takes it as its sign-in",
  }),
  expiresAt: Schema.Number,
}).annotate({ identifier: "DeviceInvite" })

export type Invite = typeof Invite.Type

export const PROTOCOLS = { phone: "vibest/phone/1", signIn: "vibest/phone-sign-in/1" } as const

export const Peer = Schema.Struct({
  publicKey: Schema.String,
  relays: Schema.NonEmptyArray(Schema.String),
})

export type Peer = typeof Peer.Type

export interface Link extends Peer {
  readonly code: string
}

const LINK = "vibest://connect?link="
const PARTS = /^([0-9a-f]{64})\.([0-9a-f]{32})\.(https?:\/\/[^\s,]+(?:,https?:\/\/[^\s,]+)*)$/

export const linkOf = ({ publicKey, code, relays }: Link) =>
  `${LINK}${encodeURIComponent(`${publicKey}.${code}.${relays.join(",")}`)}`

export const readLink = (text: string): Link | undefined => {
  const given = text.trim()
  const found = PARTS.exec(given.startsWith(LINK) ? decodeURIComponent(given.slice(LINK.length)) : given)

  if (found === null) return undefined
  const [, publicKey = "", code = "", relays = ""] = found
  const [home = "", ...own] = relays.split(",")

  return { publicKey, code, relays: [home, ...own] }
}

export const SignInInput = Schema.Struct({
  code: Schema.NonEmptyString,
  name: Schema.NonEmptyString.check(Schema.isMaxLength(80)),
})

export type SignInInput = typeof SignInInput.Type

export const SignedIn = Schema.Struct({ deviceId: ID, environmentId: EnvironmentId, name: Schema.String })

export type SignedIn = typeof SignedIn.Type

export class DeviceNotFound extends GuidedError<DeviceNotFound>()(
  "DeviceNotFound",
  { deviceId: Schema.String },
  404,
  (e) => ({
    message: `Device not found: ${e.deviceId}`,
    action: "Use an id that `vibest device ls` lists.",
    actionBy: "user",
  }),
) {}

export class DeviceLinkFailed extends GuidedError<DeviceLinkFailed>()(
  "DeviceLinkFailed",
  { message: Schema.String },
  503,
  () => ({
    action: "Check this computer's internet connection, then run `vibest device add` again.",
    actionBy: "user",
  }),
) {}
