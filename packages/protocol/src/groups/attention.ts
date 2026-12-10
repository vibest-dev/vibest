import { Attention } from "@vibest/schema/attention"
import { ProjectNotFound } from "@vibest/schema/project"
import { SessionNotFound } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { TEXT_HELP } from "../cli.ts"
import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AdmissionMiddleware, CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"
import { BooleanFromQuery } from "../schemas.ts"

const refParam = {
  attentionId: Schema.String.annotate({ description: "An attention item id (att_…), or a unique prefix of one" }),
}

const ITEM_REF = { name: "id", help: "An attention item id (att_…), or a unique prefix of one" }

const LOOKUP_ERRORS = [Forbidden, ProjectNotFound, Attention.AttentionNotFound, Attention.AmbiguousAttention] as const

const endpoints = HttpApiGroup.make("server.attention").add(
  HttpApiEndpoint.post("attention.open", "/api/attention", {
    headers: ProjectHeaders,
    payload: Attention.OpenInput,
    success: Attention.Info,
    error: [Forbidden, ProjectNotFound, Attention.InvalidAttention],
  }).pipe(
    described("Ask the user for a decision, review or unblock", "agent", {
      cli: {
        command: "attention open",
        output: "object",
        about:
          "Ask the user for a decision, a review or help with a blocker. From a session the item names that session, and the user's answer comes to it as a message",
        args: ["summary"],
        fields: {
          summary: "What the user needs to decide or do",
          issueId: { name: "issue", help: "The issue it is about: its number (1 or I-1) or id (iss_…)" },
        },
      },
    }),
  ),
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
    .pipe(
      described("Answer an attention item's session", "user", {
        cli: {
          command: "attention reply",
          output: "object",
          about:
            "Answer an open item: the message goes to its session as yours, and the item is resolved. Only the user runs this",
          args: ["attentionId", "message"],
          fields: { attentionId: { ...ITEM_REF, nonEmpty: false }, message: { help: TEXT_HELP, stdin: true } },
        },
      }),
    ),
  HttpApiEndpoint.post("attention.resolve", "/api/attention/resolve", {
    headers: ProjectHeaders,
    payload: Attention.ResolveInput,
    success: Page("AttentionResolvePage", Attention.Info),
    error: [...LOOKUP_ERRORS, Attention.InvalidAttention],
  }).pipe(
    described("Resolve attention items", "agent", {
      cli: {
        command: "attention resolve",
        output: "page",
        about:
          "Close an item without answering it (an agent withdraws its own question once it no longer needs it), or, for the user, every open item with --all",
        args: ["attentionId"],
        fields: { attentionId: ITEM_REF, all: "Every open item of this project (the user only)" },
      },
    }),
  ),
  HttpApiEndpoint.get("attention.list", "/api/attention", {
    headers: ProjectHeaders,
    query: {
      resolved: Schema.optional(BooleanFromQuery).annotateKey({ description: "Resolved items too" }),
      ...PageQuery,
    },
    success: Page("AttentionPage", Attention.Info),
    error: [Forbidden, ProjectNotFound, InvalidCursor],
  }).pipe(
    described("List attention items", "agent", {
      cli: {
        command: "attention ls",
        output: "page",
        about:
          "This project's open items, or every project's outside a project, the most recently changed first, a page at a time: {data, cursor}; pass cursor.next as --cursor for the next page",
        fields: { resolved: { name: "all", help: "Resolved items too", default: false }, ...PAGE_FIELDS },
      },
    }),
  ),
)

export type AttentionEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AttentionGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "attention",
      description: "Items that wait on the user: ask for a decision, review or unblock, list, answer, resolve",
    }),
  )
