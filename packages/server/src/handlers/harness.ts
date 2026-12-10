import { Harness, harnessGet, harnessList, harnessModels, pendingSetups } from "@vibest/core/harness"
import { Harnesses } from "@vibest/core/harness/registry"
import { VibestApi } from "@vibest/protocol/api"
import { UserCaller } from "@vibest/protocol/middleware"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const HarnessHandler = HttpApiBuilder.group(VibestApi, "server.harness", (handlers) =>
  Effect.gen(function* () {
    const harnesses = yield* Harnesses.Service
    const harness = yield* Harness.Service

    const here = <A, E>(effect: Effect.Effect<A, E, Harness.Service | Harnesses.Service>) =>
      effect.pipe(Effect.provideService(Harnesses.Service, harnesses), Effect.provideService(Harness.Service, harness))

    return handlers
      .handle("harness.setup", ({ params: { harness: only } }) =>
        UserCaller.use(() =>
          pendingSetups(only).pipe(
            Effect.provideService(Harnesses.Service, harnesses),
            Effect.provideService(Harness.Service, harness),
            Effect.map((data) => pageReply({ data })),
          ),
        ),
      )
      .handle("harness.install", ({ params: { harness: id }, payload: { reviewed } }) =>
        UserCaller.use(() => harness.install(id, reviewed)),
      )
      .handle("harness.list", () => Effect.map(here(harnessList), (data) => pageReply({ data })))
      .handle("harness.get", ({ params: { harness: name } }) => here(harnessGet(name)))
      .handle("harness.models", ({ params: { harness: name }, query: { provider } }) =>
        Effect.map(here(harnessModels(name, provider ?? null)), (data) => pageReply({ data })),
      )
  }),
)
