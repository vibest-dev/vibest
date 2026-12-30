import { Device, DeviceNotFound } from "@vibest/schema/device"
import { EnvironmentInviteFailed } from "@vibest/schema/environment"
import { Id } from "@vibest/schema/environment-id"
import { HttpApiEndpoint } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { Page } from "../page.ts"

export const DEVICE_PATH = "/api/device"

export const DeviceGroup = callerGroup(
  "device",
  "Computers, phones and tablets that may connect to this one: list, add, remove",
  HttpApiEndpoint.get("device.list", DEVICE_PATH, {
    success: Page("DevicePage", Device.Info),
    error: [Forbidden],
  }).pipe(
    described("List devices", "user", {
      here: "link",
      description: "A computer has the id of its environment. One that comes in over SSH is not listed.",
    }),
  ),
  HttpApiEndpoint.post("device.add", DEVICE_PATH, {
    payload: Device.AddInput,
    success: Device.Added,
    error: [Forbidden, EnvironmentInviteFailed],
  }).pipe(
    described("Allow a device to connect to this environment", "user", {
      here: "link",
      description: "Re-adding an existing public key updates its name and keeps the same device id.",
    }),
  ),
  HttpApiEndpoint.delete("device.remove", `${DEVICE_PATH}/:deviceId`, {
    params: { deviceId: Id },
    success: Device.Removed,
    error: [Forbidden, DeviceNotFound],
  }).pipe(described("Stop a device from connecting to this one, and close its connection", "user", { here: "link" })),
  HttpApiEndpoint.put("device.push.set", `${DEVICE_PATH}/:deviceId/push`, {
    params: { deviceId: Id },
    payload: Device.PushInput,
    success: Device.Removed,
    error: [Forbidden, DeviceNotFound],
  }).pipe(
    described("Register a device's push notification address and encryption key", "user", {
      here: "link",
    }),
  ),
  HttpApiEndpoint.delete("device.push.remove", `${DEVICE_PATH}/:deviceId/push`, {
    params: { deviceId: Id },
    success: Device.Removed,
    error: [Forbidden, DeviceNotFound],
  }).pipe(described("Stop sending push notifications to a device", "user", { here: "link" })),
)
