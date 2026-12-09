import { Credential } from "@vibest/core/provider/credential"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect, Struct } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const CredentialHandler = HttpApiBuilder.group(VibestApi, "server.credential", (handlers) =>
  Effect.gen(function* () {
    const { agent, userOnly } = yield* CallerChecks.Service
    const credentials = yield* Credential.Service

    return handlers
      .handle("credential.list", () =>
        agent("credential.list").pipe(
          Effect.andThen(credentials.list),
          Effect.map((entries) => pageReply({ data: entries.map(Struct.omit(["value"])) })),
        ),
      )
      .handle("credential.activate", ({ params }) =>
        userOnly("credential.activate").pipe(Effect.andThen(credentials.activate(params.credentialId))),
      )
      .handle("credential.remove", ({ params }) =>
        userOnly("credential.remove").pipe(Effect.andThen(credentials.remove(params.credentialId))),
      )
  }),
)
