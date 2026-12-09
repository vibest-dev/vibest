import { Secret } from "@vibest/core/secret/secret"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const SecretHandler = HttpApiBuilder.group(VibestApi, "server.secret", (handlers) =>
  Effect.gen(function* () {
    const { agent, userOnly } = yield* CallerChecks.Service
    const secrets = yield* Secret.Service

    return handlers
      .handle("secret.list", () =>
        agent("secret.list").pipe(
          Effect.andThen(secrets.list),
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("secret.set", ({ params, payload }) =>
        userOnly("secret.set").pipe(
          Effect.andThen(secrets.set({ name: params.secret, value: payload.value, description: payload.description })),
        ),
      )
      .handle("secret.remove", ({ params }) =>
        userOnly("secret.remove").pipe(Effect.andThen(secrets.remove(params.secret))),
      )
      .handle("secret.reveal", ({ params }) =>
        userOnly("secret.reveal").pipe(
          Effect.andThen(secrets.reveal(params.secret)),
          Effect.map((value) => ({ value })),
        ),
      )
      .handle("secret.read", ({ payload }) =>
        agent("secret.read").pipe(
          Effect.andThen(secrets.read(payload.path)),
          Effect.map((content) => ({ content })),
        ),
      )
      .handle("secret.write", ({ payload }) =>
        agent("secret.write").pipe(Effect.andThen(secrets.write(payload.path, payload.content))),
      )
  }),
)
