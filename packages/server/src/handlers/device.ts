import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Devices } from "../devices.ts"
import * as CallerChecks from "./caller.ts"

const PERSON = { why: "decides who may reach this computer, so only the user may call it", actionBy: "user" } as const

export const DeviceHandler = HttpApiBuilder.group(VibestApi, "server.device", (handlers) =>
  Effect.gen(function* () {
    const devices = yield* Devices.Service
    const checks = yield* CallerChecks.Service

    return handlers
      .handle("experimental.device.add", ({ payload }) =>
        Effect.andThen(checks.userOnly("device.add", PERSON), devices.add(payload.httpsPort)),
      )
      .handle("experimental.device.list", () =>
        Effect.andThen(
          checks.userOnly("device.list", PERSON),
          Effect.map(devices.list, (data) => pageReply({ data })),
        ),
      )
      .handle("experimental.device.remove", ({ params }) =>
        Effect.andThen(checks.userOnly("device.remove", PERSON), devices.remove(params.deviceId)),
      )
      .handle("experimental.device.signIn", ({ payload }) =>
        Effect.andThen(checks.userOnly("device.signIn", PERSON), devices.signIn(payload.code, payload.name)),
      )
  }),
)
