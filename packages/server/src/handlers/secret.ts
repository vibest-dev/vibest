import { Secret } from "@vibest/core/secret/secret"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Secret as SecretModel } from "@vibest/schema/secret"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const SecretHandler = HttpApiBuilder.group(VibestApi, "server.secret", (handlers) =>
  Effect.gen(function* () {
    const secrets = yield* Secret.Service

    return handlers
      .handle("secret.list", () => Effect.map(secrets.list, (data) => pageReply({ data })))
      .handle("secret.get", ({ params }) =>
        Effect.flatMap(secrets.list, (listed) => {
          const found = listed.find((info) => info.name === params.secret)

          return found === undefined
            ? Effect.fail(
                new SecretModel.SecretNotFound({
                  secret: params.secret,
                  message: `Secret not found: ${params.secret}`,
                }),
              )
            : Effect.succeed(found)
        }),
      )
      .handle("secret.set", ({ params, payload }) =>
        secrets.set({ name: params.secret, value: payload.value, description: payload.description }),
      )
      .handle("secret.remove", ({ params }) => secrets.remove(params.secret))
      .handle("secret.readFile", ({ payload }) => Effect.map(secrets.read(payload.path), (content) => ({ content })))
      .handle("secret.writeFile", ({ payload }) => secrets.write(payload.path, payload.content))
  }),
)
