import { Device, DeviceLinkFailed, DeviceNotFound } from "@vibest/schema/device"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

export const DEVICE_PATH = "/api/experimental/device"

const endpoints = HttpApiGroup.make("server.device").add(
  HttpApiEndpoint.post("experimental.device.add", "/api/experimental/device", {
    success: Device.Invite,
    error: [Forbidden, DeviceLinkFailed],
  }).pipe(
    described("Make the one-time link that signs in the Vibest phone app", "user", {
      here: "process",
      description:
        "The link carries this computer's public key, a relay server to reach it by and a code that works once, within five minutes. The phone proves its own key from then on",
    }),
  ),
  HttpApiEndpoint.get("experimental.device.list", "/api/experimental/device", {
    success: Page("DevicePage", Device.Info),
    error: [Forbidden],
  }).pipe(
    described("List the phones that are signed in", "user", {
      here: "process",
      cli: {
        command: "device ls",
        output: "page",
        about: "The phones that are signed in to this vibestd, the last used first",
      },
    }),
  ),
  HttpApiEndpoint.delete("experimental.device.remove", "/api/experimental/device/:deviceId", {
    params: { deviceId: Schema.String.annotate({ description: "Device id (dev_…)" }) },
    success: HttpApiSchema.NoContent,
    error: [Forbidden, DeviceNotFound],
  }).pipe(
    described("Sign a phone out at once", "user", {
      here: "process",
      cli: {
        command: "device remove",
        aliases: ["rm"],
        output: "none",
        about: "Sign a phone out at once",
        args: ["deviceId"],
        fields: { deviceId: { name: "id", help: "The id from vibest device ls (dev_…)" } },
      },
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
      description: "Phones that are signed in to this vibestd: add, list, remove",
    }),
  )
