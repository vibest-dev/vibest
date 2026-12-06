import { Secret } from "@vibest/core/secret/secret"
import { VibestApi } from "@vibest/protocol/api"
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
          Effect.map((data) => ({ data })),
        ),
      )
      .handle("secret.set", ({ params, payload }) =>
        userOnly("secret.set").pipe(
          Effect.andThen(secrets.set({ name: params.name, value: payload.value, description: payload.description })),
        ),
      )
      .handle("secret.remove", ({ params }) =>
        userOnly("secret.remove").pipe(Effect.andThen(secrets.remove(params.name))),
      )
      .handle("secret.reveal", ({ params }) =>
        userOnly("secret.reveal").pipe(
          Effect.andThen(secrets.reveal(params.name)),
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
