import { InvalidRequest } from "@vibest/schema/error"
import {
  DecisionRequest,
  Generate,
  ModelNotFound,
  ProviderRequestFailed,
  ServiceUnavailable,
  ModelUnsupported,
} from "@vibest/schema/provider"
import { HttpApiEndpoint } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"

export const GenerateGroup = callerGroup(
  "generate",
  "Experimental: ask a decision model typed questions about some input",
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
