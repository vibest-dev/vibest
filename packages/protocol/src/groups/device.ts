import { Device, DeviceNotFound } from "@vibest/schema/device"
import { Id } from "@vibest/schema/environment-id"
import { HttpApiEndpoint } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { Page } from "../page.ts"

export const DEVICE_PATH = "/api/device"

export const DeviceGroup = callerGroup(
  "device",
  "Computers, phones and tablets that an invite code let connect to this one: list, remove",
  HttpApiEndpoint.get("device.list", DEVICE_PATH, {
    success: Page("DevicePage", Device.Info),
    error: [Forbidden],
  }).pipe(
    described("List devices", "user", {
      here: "link",
      description: "A computer has the id of its environment. One that comes in over SSH is not listed.",
    }),
  ),
  HttpApiEndpoint.delete("device.remove", `${DEVICE_PATH}/:deviceId`, {
    params: { deviceId: Id },
    success: Device.Removed,
    error: [Forbidden, DeviceNotFound],
  }).pipe(described("Stop a device from connecting to this one, and close its connection", "user", { here: "link" })),
)
