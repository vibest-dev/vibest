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

export const Via = Schema.Literals(["local", "tailscale"]).annotate({
  identifier: "DeviceVia",
  description: "local: on this computer, at 127.0.0.1; tailscale: from another device in the user's Tailscale network",
})

export type Via = typeof Via.Type

export const Info = Schema.Struct({
  deviceId: ID,
  name: Schema.String.annotate({ description: "The phone's own name, or the browser and system" }),
  via: Via,
  createdAt: Schema.Number,
  usedAt: Schema.Number.annotate({ description: "When it was last used, to the day; it is signed out 30 days later" }),
}).annotate({ identifier: "DeviceInfo" })

export type Info = typeof Info.Type

export const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))

export const AddInput = Schema.Struct({
  httpsPort: Schema.optionalKey(Port).annotate({
    description: "The port Tailscale serves Vibest on (default 443, or the one used before)",
  }),
}).annotate({ identifier: "DeviceAddInput" })

export type AddInput = typeof AddInput.Type

export const Invite = Schema.Struct({
  url: Schema.String.annotate({
    description:
      "The one-time link to show as a QR code. Opened in a browser it signs that browser in; the phone app takes it as its sign-in",
  }),
  expiresAt: Schema.Number,
}).annotate({ identifier: "DeviceInvite" })

export type Invite = typeof Invite.Type

export const SignInInput = Schema.Struct({
  code: Schema.NonEmptyString.annotate({ description: "code in the link" }),
  name: Schema.NonEmptyString.check(Schema.isMaxLength(80)).annotate({ description: "The phone's own name" }),
}).annotate({ identifier: "DeviceSignInInput" })

export type SignInInput = typeof SignInInput.Type

export const SignedIn = Schema.Struct({
  deviceId: ID,
  token: Schema.String.annotate({ description: "The device's own bearer token; it is shown once" }),
  environmentId: EnvironmentId,
  name: Schema.String.annotate({ description: "The computer's name" }),
}).annotate({ identifier: "DeviceSignedIn" })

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

export class InvalidDeviceCode extends GuidedError<InvalidDeviceCode>()("InvalidDeviceCode", {}, 410, () => ({
  message: "This code was used already or is too old",
  action: "Make a new one on the computer: `vibest device add`.",
  actionBy: "user",
})) {}

const TAILSCALE = {
  not_installed: {
    message: "Tailscale is not installed on this computer",
    action:
      "Install it from https://tailscale.com/download and sign in, here and on the phone. Then add the device again.",
  },
  not_connected: {
    message: "Tailscale is not connected on this computer",
    action: "Open Tailscale, sign in and connect. Then add the device again.",
  },
  https_off: {
    message: "HTTPS certificates are off in your Tailscale network",
    action:
      "Turn on HTTPS Certificates at https://login.tailscale.com/admin/dns (MagicDNS must be on). Then add the device again.",
  },
  not_allowed: {
    message: "Tailscale does not let this user serve an address",
    action: "Run `sudo tailscale set --operator=$USER` once. Then add the device again.",
  },
  failed: {
    message: "Tailscale did not answer as expected",
    action: "Check that `tailscale status` and `tailscale serve status` work. Then add the device again.",
  },
} as const

export class TailscaleUnavailable extends GuidedError<TailscaleUnavailable>()(
  "TailscaleUnavailable",
  { reason: Schema.Literals(["not_installed", "not_connected", "https_off", "not_allowed", "failed"]) },
  503,
  (e) => ({ ...TAILSCALE[e.reason], actionBy: "user" }),
) {}

export class TailscalePortTaken extends GuidedError<TailscalePortTaken>()(
  "TailscalePortTaken",
  { httpsPort: Port },
  409,
  (e) => ({
    message: `Tailscale already serves something else on port ${e.httpsPort} of this computer`,
    action: `Use another port: \`vibest device add --https-port ${e.httpsPort === 8443 ? 10000 : 8443}\`.`,
    actionBy: "user",
  }),
) {}
