import { Generate } from "@vibest/core/provider/generate"
import { VibestApi } from "@vibest/protocol/api"
import { InvalidRequestError } from "@vibest/schema/error"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const GenerateHandler = HttpApiBuilder.group(VibestApi, "server.generate", (handlers) =>
  Effect.gen(function* () {
    const generate = yield* Generate.Service

    return handlers.handle("experimental.generate.decisions", ({ payload }) =>
      new Set(payload.questions.map((question) => question.name)).size === payload.questions.length
        ? generate.decisions(payload)
        : Effect.fail(
            new InvalidRequestError({ message: "Decision question names must be unique", field: "questions" }),
          ),
    )
  }),
)
