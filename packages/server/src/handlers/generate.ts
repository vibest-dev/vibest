import { Generate } from "@vibest/core/provider/generate"
import { VibestApi } from "@vibest/protocol/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const GenerateHandler = HttpApiBuilder.group(VibestApi, "server.generate", (handlers) =>
  Effect.gen(function* () {
    const generate = yield* Generate.Service

    return handlers.handle("experimental.generate.decisions", ({ payload }) => generate.decisions(payload))
  }),
)
