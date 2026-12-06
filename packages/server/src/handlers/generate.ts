import { Generate } from "@vibest/core/provider/generate"
import { VibestApi } from "@vibest/protocol/api"
import { InvalidRequestError } from "@vibest/schema/error"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const GenerateHandler = HttpApiBuilder.group(VibestApi, "server.generate", (handlers) =>
  Effect.gen(function* () {
    const { agent } = yield* CallerChecks.Service
    const generate = yield* Generate.Service

    return handlers.handle("experimental.generate.decisions", ({ payload }) =>
      agent("experimental.generate.decisions").pipe(
        Effect.andThen(
          new Set(payload.questions.map((question) => question.name)).size === payload.questions.length
            ? generate.decisions(payload)
            : new InvalidRequestError({ message: "Decision question names must be unique", field: "questions" }),
        ),
        Effect.map((data) => ({ data })),
      ),
    )
  }),
)
