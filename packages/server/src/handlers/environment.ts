import { Environments } from "@vibest/core/environment/environments"
import { Identity } from "@vibest/core/identity"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Guests } from "../environment/guests.ts"
import { Load } from "../environment/load.ts"
import * as CallerChecks from "./caller.ts"

const CONTROL = { why: "decides who controls this machine, so only the user may call it", actionBy: "user" } as const

const REPLACES = {
  why: "replaces vibestd on another machine, so only the user may start it",
  actionBy: "user",
} as const

export const EnvironmentHandler = HttpApiBuilder.group(VibestApi, "server.environment", (handlers) =>
  Effect.gen(function* () {
    const environments = yield* Environments.Service
    const load = yield* Load.Service
    const self = yield* Identity.Service
    const guests = yield* Guests.Service
    const { userOnly } = yield* CallerChecks.Service

    return handlers
      .handle("environment.list", () =>
        Effect.map(Effect.all([environments.listing, guests.list]), ([data, allowed]) => ({
          ...pageReply({ data }),
          environmentId: self.id,
          name: self.name,
          ...allowed,
        })),
      )
      .handle("environment.add", ({ payload: { name, target } }) => environments.add(name, target))
      .handle("environment.invite", () => userOnly("environment.invite", CONTROL).pipe(Effect.andThen(guests.invite())))
      .handle("environment.revoke", ({ params: { environmentId } }) =>
        userOnly("environment.revoke", CONTROL).pipe(Effect.andThen(guests.revoke(environmentId))),
      )
      .handle("experimental.environment.load", () => load.read())
      .handle("environment.connect", ({ params: { environmentId } }) => environments.connect(environmentId))
      .handle("environment.upgrade", ({ params: { environmentId }, payload }) =>
        userOnly("environment.upgrade", REPLACES).pipe(
          Effect.andThen(environments.upgrade(environmentId, payload.restartAgents)),
        ),
      )
      .handle("environment.remove", ({ params: { environmentId } }) => environments.remove(environmentId))
  }),
)
