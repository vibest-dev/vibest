import { Attention } from "@vibest/schema/attention"
import { NoSuchSession, NotInRepository } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { BooleanFromQuery } from "../schemas.ts"

const refParam = { ref: Schema.String }

const LOOKUP_ERRORS = [Forbidden, NotInRepository, Attention.NoSuchAttention, Attention.AmbiguousAttention] as const

const endpoints = HttpApiGroup.make("server.attention").add(
  HttpApiEndpoint.post("attention.open", "/api/attention", {
    payload: Attention.OpenInput,
    success: Attention.Info,
    error: [Forbidden, NotInRepository, Attention.InvalidAttention],
  }).pipe(described("Ask the user for a decision, review or unblock", "agent")),
  HttpApiEndpoint.post("attention.reply", "/api/attention/:ref/reply", {
    params: refParam,
    payload: Schema.Struct({ message: Schema.String, directory: Schema.optional(Schema.String) }),
    success: Attention.Info,
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention, NoSuchSession],
  })
    .middleware(UserMiddleware)
    .middleware(AdmissionMiddleware)
    .pipe(described("Answer an attention item's session", "user")),
  HttpApiEndpoint.post("attention.resolve", "/api/attention/resolve", {
    payload: Attention.ResolveInput,
    success: Schema.Array(Attention.Info),
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention],
  }).pipe(described("Resolve attention items", "agent")),
  HttpApiEndpoint.get("attention.list", "/api/attention", {
    query: { all: Schema.optional(BooleanFromQuery) },
    success: Schema.Array(Attention.Info),
    error: [Forbidden, NotInRepository],
  }).pipe(described("List attention items", "agent")),
)

export type AttentionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AttentionGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "attention" }))
