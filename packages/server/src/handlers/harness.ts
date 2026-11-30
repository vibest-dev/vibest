import { Harness, harnessCatalog } from "@vibest/core/harness"
import { forProvider } from "@vibest/core/harness/models"
import { Harnesses } from "@vibest/core/harness/registry"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { CALLER_HEADER } from "@vibest/protocol/protocol"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { reader } from "../gates.ts"
import { Remote } from "../machine/remote.ts"
import * as CallerChecks from "./caller.ts"

export const HarnessHandler = HttpApiBuilder.group(VibestApi, "server.harness", (handlers) =>
  Effect.gen(function* () {
    const harnesses = yield* Harnesses.Service
    const harness = yield* Harness.Service
    const remote = yield* Remote.Service
    const checks = yield* CallerChecks.Service

    const pendingSetup = (id: string) =>
      Effect.flatMap(harness.available(id), (installed) =>
        installed
          ? Effect.map(harness.setupPlan(id), (plan) => (plan === undefined ? [] : [plan]))
          : Effect.succeed([]),
      )

    return handlers
      .handle("harness.setupPlan", ({ query: { harness: only } }) =>
        Effect.andThen(
          checks.cliOnly("harness.setupPlan"),
          only === undefined
            ? Effect.map(
                Effect.forEach(harnesses.all, ({ id }) =>
                  pendingSetup(id).pipe(Effect.catchTag("HarnessUnavailable", () => Effect.succeed([]))),
                ),
                (plans) => plans.flat(),
              )
            : harness.setupPlan(only).pipe(Effect.map((plan) => (plan === undefined ? [] : [plan]))),
        ),
      )
      .handle("harness.setup", ({ payload: { harness: id, reviewed } }) =>
        Effect.andThen(checks.cliOnly("harness.setup"), harness.applySetup(id, reviewed)),
      )
      .handle("harness.list", ({ query: { provider, machine } }) =>
        Effect.gen(function* () {
          if (machine !== undefined) {
            const request = yield* HttpServerRequest.HttpServerRequest

            if (reader(request.headers)(CALLER_HEADER) === "remote")
              return yield* new Forbidden({
                method: "harness.list",
                message: "a remote asks for this machine's harnesses only",
              })

            return yield* remote.harnesses(machine, provider)
          }

          const choices = yield* harnessCatalog.pipe(
            Effect.provideService(Harnesses.Service, harnesses),
            Effect.provideService(Harness.Service, harness),
          )

          return provider === undefined ? choices : forProvider(choices, harnesses, provider)
        }),
      )
  }),
)
