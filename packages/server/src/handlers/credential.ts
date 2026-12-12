import { Credential } from "@vibest/core/provider/credential"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect, Struct } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const CredentialHandler = HttpApiBuilder.group(VibestApi, "server.credential", (handlers) =>
  Effect.gen(function* () {
    const credentials = yield* Credential.Service

    return handlers
      .handle("credential.list", () =>
        Effect.map(credentials.list, (entries) => pageReply({ data: entries.map(Struct.omit(["value"])) })),
      )
      .handle("credential.activate", ({ params }) => credentials.activate(params.credentialId))
      .handle("credential.remove", ({ params }) => credentials.remove(params.credentialId))
  }),
)
