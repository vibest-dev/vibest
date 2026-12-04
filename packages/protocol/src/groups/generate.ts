import { InvalidRequestError } from "@vibest/schema/error"
import {
  Generate,
  ModelNotFoundError,
  ProviderRequestError,
  ServiceUnavailableError,
  UnsupportedModelError,
} from "@vibest/schema/provider"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.generate").add(
  HttpApiEndpoint.post("experimental.generate.decisions", "/api/experimental/generate/decisions", {
    payload: Generate.DecisionRequest,
    success: Schema.Struct({ data: Generate.DecisionResult }).annotate({ identifier: "GenerateDecisionsResponse" }),
    error: [
      Forbidden,
      InvalidRequestError,
      ModelNotFoundError,
      UnsupportedModelError,
      ProviderRequestError,
      ServiceUnavailableError,
    ],
  }).pipe(
    described("Generate decisions", "agent", {
      description:
        "Ask a decision model typed predicate, choice and score questions about the input and return one probability-bearing answer per question, in question order. Stateless: nothing is stored.",
      codemode: "offered",
    }),
  ),
)

export type GenerateEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const GenerateGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "generate" }))
