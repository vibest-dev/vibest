import { Attention } from "@vibest/schema/attention"
import { ProjectNotFound } from "@vibest/schema/project"
import { SessionNotFound } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"
import { BooleanFromQuery } from "../schemas.ts"

const refParam = {
  attentionId: Schema.String.annotate({ description: "An attention item id (att_…), or a unique prefix of one" }),
}

const LOOKUP_ERRORS = [Forbidden, ProjectNotFound, Attention.AttentionNotFound, Attention.AmbiguousAttention] as const

const endpoints = HttpApiGroup.make("server.attention").add(
  HttpApiEndpoint.post("attention.open", "/api/attention", {
    headers: ProjectHeaders,
    payload: Attention.OpenInput,
    success: Attention.Info,
    error: [Forbidden, ProjectNotFound, Attention.InvalidAttention],
  }).pipe(described("Ask the user for a decision, review or unblock", "agent")),
  HttpApiEndpoint.post("attention.reply", "/api/attention/:attentionId/reply", {
    params: refParam,
    headers: ProjectHeaders,
    payload: Schema.Struct({
      message: Schema.String.annotate({ description: "The reply text; - reads it from stdin" }),
    }),
    success: Attention.Info,
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention, SessionNotFound],
  })
    .middleware(UserMiddleware)
    .middleware(AdmissionMiddleware)
    .pipe(described("Answer an attention item's session", "user")),
  HttpApiEndpoint.post("attention.resolve", "/api/attention/resolve", {
    headers: ProjectHeaders,
    payload: Attention.ResolveInput,
    success: Schema.Array(Attention.Info),
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention],
  }).pipe(described("Resolve attention items", "agent")),
  HttpApiEndpoint.get("attention.list", "/api/attention", {
    headers: ProjectHeaders,
    query: { all: Schema.optional(BooleanFromQuery).annotateKey({ description: "Resolved items too" }), ...PageQuery },
    success: Page("AttentionPage", Attention.Info),
    error: [Forbidden, ProjectNotFound, InvalidCursor],
  }).pipe(described("List attention items", "agent")),
)

export type AttentionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AttentionGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "attention" }))
