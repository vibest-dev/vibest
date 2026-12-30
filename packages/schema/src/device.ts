import { Schema } from "effect"

import { Id } from "./environment-id.ts"
import { GuidedError } from "./error.ts"

export * as Device from "./device.ts"

export const Info = Schema.Struct({
  deviceId: Id,
  name: Schema.String,
  connected: Schema.Boolean,
  createdAt: Schema.Number,
  usedAt: Schema.optionalKey(Schema.Number).annotateKey({
    description:
      "When a phone or tablet last connected, to the day; 30 days later its access ends. A computer has none, its access stays",
  }),
}).annotate({
  identifier: "Device",
  description: "A computer, phone or tablet that an invite code let connect to this one",
})

export type Info = typeof Info.Type

export const PUBLIC_KEY = /^[0-9a-f]{64}$/u

export const AddInput = Schema.Struct({
  publicKey: Schema.String.check(Schema.isPattern(PUBLIC_KEY)).annotateKey({
    description: "The device's iroh public key (64 lowercase hex characters)",
  }),
  name: Schema.NonEmptyString.check(Schema.isMaxLength(80)).annotateKey({
    description: "The device's name",
  }),
}).annotate({
  identifier: "DeviceAddInput",
  description: "A device to let connect to this environment",
})

export type AddInput = typeof AddInput.Type

export const Added = Schema.Struct({
  deviceId: Id,
  environmentId: Id,
  name: Schema.String,
}).annotate({
  identifier: "DeviceAdded",
  description: "The added device's id and this environment's id and name",
})

export type Added = typeof Added.Type

export const Removed = Schema.Struct({ deviceId: Id, name: Schema.String }).annotate({ identifier: "DeviceRemoved" })

export type Removed = typeof Removed.Type

export const PushInput = Schema.Struct({
  type: Schema.Literal("apns"),
  token: Schema.NonEmptyString,
  publicKey: Schema.NonEmptyString,
}).annotate({
  identifier: "DevicePushInput",
  description: "Where and with which public key to send encrypted push notifications for this device",
})

export type PushInput = typeof PushInput.Type

export class DeviceNotFound extends GuidedError<DeviceNotFound>()(
  "DeviceNotFound",
  { deviceId: Id, known: Schema.Array(Id), message: Schema.String },
  404,
  () => ({ action: "Use the ID of a device that `vibest device ls` lists.", actionBy: "user" }),
) {
  static of(deviceId: Id, known: ReadonlyArray<Id>) {
    return new DeviceNotFound({
      deviceId,
      known,
      message: `${deviceId} is not a device here; ${known.length === 0 ? "there are none" : "devices: " + known.join(", ")}`,
    })
  }
}
