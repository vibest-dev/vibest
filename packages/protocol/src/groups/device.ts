import {
  Device,
  DeviceNotFound,
  InvalidDeviceCode,
  TailscalePortTaken,
  TailscaleUnavailable,
} from "@vibest/schema/device"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

export const DEVICE_PATH = "/api/experimental/device"

export const DEVICE_SIGN_IN_PATH = `${DEVICE_PATH}/sign-in` as const

const endpoints = HttpApiGroup.make("server.device").add(
  HttpApiEndpoint.post("experimental.device.add", "/api/experimental/device", {
    payload: Device.AddInput,
    success: Device.Invite,
    error: [Forbidden, TailscaleUnavailable, TailscalePortTaken],
  }).pipe(
    described("Make the one-time link that signs in a phone or a browser through Tailscale", "user", {
      here: "process",
      description:
        "Has Tailscale serve this vibestd to the user's own Tailscale network (tailscale serve) when it does not yet, and makes a link that works once, within five minutes. An error says in plain words what is missing",
    }),
  ),
  HttpApiEndpoint.get("experimental.device.list", "/api/experimental/device", {
    success: Page("DevicePage", Device.Info),
    error: [Forbidden],
  }).pipe(
    described("List the phones and browsers that are signed in", "user", {
      here: "process",
      cli: {
        command: "device ls",
        output: "page",
        about: "The phones and browsers that are signed in to this vibestd, the last used first",
      },
    }),
  ),
  HttpApiEndpoint.delete("experimental.device.remove", "/api/experimental/device/:deviceId", {
    params: { deviceId: Schema.String.annotate({ description: "Device id (dev_…)" }) },
    success: HttpApiSchema.NoContent,
    error: [Forbidden, DeviceNotFound],
  }).pipe(
    described("Sign a phone or a browser out at once", "user", {
      here: "process",
      cli: {
        command: "device remove",
        aliases: ["rm"],
        output: "none",
        about: "Sign a phone or a browser out at once",
        args: ["deviceId"],
        fields: { deviceId: { name: "id", help: "The id from vibest device ls (dev_…)" } },
      },
    }),
  ),
  HttpApiEndpoint.post("experimental.device.signIn", DEVICE_SIGN_IN_PATH, {
    payload: Device.SignInInput,
    success: Device.SignedIn,
    error: [Forbidden, InvalidDeviceCode],
  }).pipe(
    described("Sign the phone app in with the code of a link", "user", {
      here: "process",
      raw: false,
      description:
        "The one operation the TCP listener takes without authorization: the code is the authorization. The answer's token is the device's bearer from then on",
    }),
  ),
)

export type DeviceEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const DeviceGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "device",
      description: "Phones and browsers that are signed in to this vibestd: add, list, remove",
    }),
  )
