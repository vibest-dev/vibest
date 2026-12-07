import { Harness, harnessAvailability, harnessModels, pendingSetups } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { VibestApi } from "@vibest/protocol/api"
import { UserCaller } from "@vibest/protocol/middleware"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { askedHere } from "../gates.ts"
import { Remote } from "../machine/remote.ts"

export const HarnessHandler = HttpApiBuilder.group(VibestApi, "server.harness", (handlers) =>
  Effect.gen(function* () {
    const harnesses = yield* Harnesses.Service
    const harness = yield* Harness.Service
    const remote = yield* Remote.Service

    return handlers
      .handle("harness.setup", ({ query: { harness: only } }) =>
        UserCaller.use(() =>
          pendingSetups(only).pipe(
            Effect.provideService(Harnesses.Service, harnesses),
            Effect.provideService(Harness.Service, harness),
          ),
        ),
      )
      .handle("harness.install", ({ payload: { harness: id, reviewed } }) =>
        UserCaller.use(() => harness.install(id, reviewed)),
      )
      .handle("harness.list", ({ query: { machine } }) =>
        Effect.gen(function* () {
          if (machine !== undefined) {
            yield* askedHere("harness.list", "harnesses")

            return yield* remote.harnesses(machine)
          }

          return yield* harnessAvailability.pipe(
            Effect.provideService(Harnesses.Service, harnesses),
            Effect.provideService(Harness.Service, harness),
          )
        }),
      )
      .handle("harness.models", ({ params: { harness: id }, query: { provider, machine } }) =>
        Effect.gen(function* () {
          if (machine !== undefined) {
            yield* askedHere("harness.models", "harness models")

            return yield* remote.harnessModels(machine, id, provider)
          }

          return yield* harnessModels(id, provider ?? null).pipe(
            Effect.provideService(Harnesses.Service, harnesses),
            Effect.provideService(Harness.Service, harness),
          )
        }),
      )
  }),
)
