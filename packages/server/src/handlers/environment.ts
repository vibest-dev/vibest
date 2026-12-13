import { Environments } from "@vibest/core/environment/environments"
import { Identity } from "@vibest/core/identity"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Load } from "../environment/load.ts"

export const EnvironmentHandler = HttpApiBuilder.group(VibestApi, "server.environment", (handlers) =>
  Effect.gen(function* () {
    const environments = yield* Environments.Service
    const load = yield* Load.Service
    const self = yield* Identity.Service

    return handlers
      .handle("environment.list", () =>
        Effect.map(environments.listing, (data) => ({ ...pageReply({ data }), environmentId: self.id })),
      )
      .handle("environment.add", ({ payload: { name, target } }) => environments.add(name, target))
      .handle("experimental.environment.load", () => load.read())
      .handle("environment.connect", ({ params: { environmentId } }) => environments.connect(environmentId))
      .handle("environment.remove", ({ params: { environmentId } }) => environments.remove(environmentId))
  }),
)
