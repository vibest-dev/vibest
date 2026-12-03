import { Credential } from "@vibest/core/provider/credential"
import { VibestApi } from "@vibest/protocol/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const CredentialHandler = HttpApiBuilder.group(VibestApi, "server.credential", (handlers) =>
  Effect.gen(function* () {
    const { userOnly } = yield* CallerChecks.Service
    const credentials = yield* Credential.Service

    return handlers
      .handle("credential.list", () =>
        userOnly("credential.list").pipe(
          Effect.andThen(credentials.list),
          Effect.map((data) => ({ data })),
        ),
      )
      .handle("credential.create", ({ payload }) =>
        userOnly("credential.create").pipe(
          Effect.andThen(credentials.create(payload)),
          Effect.map((data) => ({ data })),
        ),
      )
      .handle("credential.activate", ({ params }) =>
        userOnly("credential.activate").pipe(Effect.andThen(credentials.activate(params.credentialID))),
      )
      .handle("credential.remove", ({ params }) =>
        userOnly("credential.remove").pipe(Effect.andThen(credentials.remove(params.credentialID))),
      )
  }),
)
