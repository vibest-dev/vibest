import { InvalidRequest } from "@vibest/schema/error"
import {
  Generate,
  ModelNotFound,
  ProviderRequestFailed,
  ServiceUnavailable,
  ModelUnsupported,
} from "@vibest/schema/provider"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const DecisionRequest = Generate.DecisionRequest.mapFields((fields) => ({
  ...fields,
  questions: fields.questions.annotate({
    description: "Question names must be unique; duplicates fail with InvalidRequest",
  }),
})).annotate({ identifier: "Generate.DecisionRequest" })

const endpoints = HttpApiGroup.make("server.generate").add(
  HttpApiEndpoint.post("experimental.generate.decisions", "/api/experimental/generate/decisions", {
    payload: DecisionRequest,
    success: Generate.DecisionResult,
    error: [Forbidden, InvalidRequest, ModelNotFound, ModelUnsupported, ProviderRequestFailed, ServiceUnavailable],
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
  .annotateMerge(
    OpenApi.annotations({
      title: "generate",
      description: "Experimental: ask a decision model typed questions about some input",
    }),
  )
