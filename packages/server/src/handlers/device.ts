import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Guests } from "../environment/guests.ts"
import * as CallerChecks from "./caller.ts"

const CONTROL = { why: "is about who controls this machine, so only the user may call it", actionBy: "user" } as const

export const DeviceHandler = HttpApiBuilder.group(VibestApi, "server.device", (handlers) =>
  Effect.gen(function* () {
    const guests = yield* Guests.Service
    const { userOnly } = yield* CallerChecks.Service

    return handlers
      .handle("device.list", () =>
        userOnly("device.list", CONTROL).pipe(
          Effect.andThen(guests.devices),
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("device.remove", ({ params: { deviceId } }) =>
        userOnly("device.remove", CONTROL).pipe(Effect.andThen(guests.remove(deviceId))),
      )
  }),
)
