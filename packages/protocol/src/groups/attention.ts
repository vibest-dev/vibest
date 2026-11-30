import { Attention } from "@vibest/schema/attention"
import { NoSuchSession, NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserOnlyMiddleware } from "../middleware.ts"
import { BooleanFromQuery } from "../schemas.ts"

const refParam = { ref: Schema.String }

const LOOKUP_ERRORS = [Forbidden, NotInRepository, Attention.NoSuchAttention, Attention.AmbiguousAttention] as const

export const AttentionGroup = HttpApiGroup.make("server.attention")
  .add(
    HttpApiEndpoint.post("attention.open", "/api/attention", {
      payload: Attention.OpenInput,
      success: Attention.Info,
      error: [Forbidden, NotInRepository, Attention.InvalidAttention],
    }).annotateMerge(
      OpenApi.annotations({ identifier: "attention.open", summary: "Ask the user for a decision, review or unblock" }),
    ),
  )
  .add(
    HttpApiEndpoint.post("attention.reply", "/api/attention/:ref/reply", {
      params: refParam,
      payload: Schema.Struct({ message: Schema.String, directory: Schema.optional(Schema.String) }),
      success: Attention.Info,
      error: [...LOOKUP_ERRORS, Attention.InvalidAttention, NoSuchSession],
    })
      .middleware(UserOnlyMiddleware)
      .middleware(AdmissionMiddleware)
      .annotateMerge(
        OpenApi.annotations({ identifier: "attention.reply", summary: "Answer an attention item's session" }),
      ),
  )
  .add(
    HttpApiEndpoint.post("attention.resolve", "/api/attention/resolve", {
      payload: Attention.ResolveInput,
      success: Schema.Array(Attention.Info),
      error: [...LOOKUP_ERRORS, Attention.InvalidAttention],
    }).annotateMerge(OpenApi.annotations({ identifier: "attention.resolve", summary: "Resolve attention items" })),
  )
  .add(
    HttpApiEndpoint.get("attention.list", "/api/attention", {
      query: { all: Schema.optional(BooleanFromQuery) },
      success: Schema.Array(Attention.Info),
      error: [Forbidden, NotInRepository],
    }).annotateMerge(OpenApi.annotations({ identifier: "attention.list", summary: "List attention items" })),
  )
  .add(
    HttpApiEndpoint.get("attention.get", "/api/attention/:ref", {
      params: refParam,
      success: Attention.Info,
      error: [...LOOKUP_ERRORS],
    }).annotateMerge(OpenApi.annotations({ identifier: "attention.get", summary: "Get one attention item" })),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "attention" }))
